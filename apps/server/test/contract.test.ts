import { contracts, outboundMessages, roles, suppliers, userRoles } from '@zaidentia/db';
import { and, eq } from 'drizzle-orm';
import { beforeAll, expect, it } from 'vitest';
import type { Actor } from '../src/modules/actor.js';
import { addMonths } from '../src/modules/contracts/contract.service.js';
import { diffContents, fill, lineDiff } from '../src/modules/contracts/render.js';
import { addDays } from '../src/modules/pricing/price.service.js';
import { createServices, type Services } from '../src/services.js';
import { bizRegNo, describeDb, makeActor, testDb } from './helpers.js';

it('adds months with end-of-month clamping', () => {
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
  expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
  expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
  expect(addMonths('2027-01-01', 12)).toBe('2028-01-01');
});

it('fills placeholders and reports the missing ones', () => {
  const r = fill('{{a}}와 {{ b }} 그리고 {{var.기간}}', { a: '갑', b: '', 'var.기간': '1년' });
  expect(r.text).toBe('갑와 {{ b }} 그리고 1년');
  expect(r.missing).toEqual(['b']);
});

it('diffs clause texts line by line', () => {
  expect(lineDiff('a\nb\nc', 'a\nx\nc')).toEqual([
    { op: 'same', text: 'a' },
    { op: 'del', text: 'b' },
    { op: 'add', text: 'x' },
    { op: 'same', text: 'c' },
  ]);
  const header = {
    title: 't',
    kind: 'master',
    buyerName: 'B',
    supplierName: 'S',
    supplierBizRegNo: '1',
    supplierCeo: null,
    startDate: '2027-01-01',
    endDate: null,
    autoRenew: false,
    renewalMonths: null,
    noticeDays: 30,
    amount: null,
    currency: 'KRW',
    paymentTerms: null,
    deliveryTerms: null,
  };
  const c = (key: string, text: string) => ({
    key,
    clauseId: null,
    code: null,
    title: key,
    category: 'other',
    mandatory: false,
    raw: text,
    text,
  });
  const d = diffContents(
    { header, clauses: [c('c1', 'x'), c('c2', 'y'), c('c3', 'z')] },
    { header: { ...header, noticeDays: 60 }, clauses: [c('c3', 'z'), c('c1', 'x2'), c('c4', 'n')] },
  );
  expect(d.summary).toEqual({ added: 1, removed: 1, changed: 1, moved: 1 });
  expect(d.header.map((h) => h.field)).toEqual(['noticeDays']);
});

describeDb('Contracts', () => {
  let svc: Services;
  let db: Awaited<ReturnType<typeof testDb>>['db'];
  let buyer: Actor;
  let manager: Actor;
  let exec: Actor;
  let portalA: Actor;
  let portalB: Actor;
  const run = Date.now() % 1e6;
  const sup: Record<string, { id: string; name: string }> = {};

  const approveAll = async (approvalId: string) => {
    await svc.approvals.decide({ requestId: approvalId, decision: 'approve' }, manager);
    const after = await svc.approvals.get(approvalId, buyer);
    if (after.status === 'pending') {
      await svc.approvals.decide({ requestId: approvalId, decision: 'approve' }, exec);
    }
  };
  const mails = (contractId: string) =>
    db
      .select()
      .from(outboundMessages)
      .where(and(eq(outboundMessages.relatedType, 'contract'), eq(outboundMessages.relatedId, contractId)));

  beforeAll(async () => {
    ({ db } = await testDb());
    svc = createServices(db);
    buyer = await makeActor(db);
    manager = await makeActor(db, { permissions: ['contract:read', 'approval:act'] });
    exec = await makeActor(db, { permissions: ['contract:read', 'approval:act'] });
    for (const [actor, code] of [
      [manager, 'purchasing_manager'],
      [exec, 'executive'],
    ] as const) {
      const [role] = await db.select().from(roles).where(eq(roles.code, code));
      await db.insert(userRoles).values({ userId: actor.userId!, roleId: role!.id });
    }
    for (const [i, key] of ['A', 'B', 'C'].entries()) {
      const s = await svc.suppliers.create(
        {
          name: `계약사${key}-${run}`,
          bizRegNo: bizRegNo(run * 10 + i + 700),
          contacts: [],
          categoryIds: [],
        } as never,
        buyer,
      );
      await db.update(suppliers).set({ status: 'approved' }).where(eq(suppliers.id, s.id));
      sup[key] = { id: s.id, name: s.name };
    }
    portalA = await makeActor(db, {
      supplierId: sup.A!.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });
    portalB = await makeActor(db, {
      supplierId: sup.B!.id,
      permissions: ['portal:access'],
      channel: 'portal',
    });
  });

  it('negotiates, approves, signs, renews and amends a master agreement', async () => {
    const templates = await svc.contracts.listTemplates({ includeInactive: false }, buyer);
    expect(templates.map((t) => t.code)).toEqual(expect.arrayContaining(['STD-MASTER', 'STD-NDA']));

    const draft = await svc.contracts.create(
      {
        templateCode: 'STD-MASTER',
        supplierId: sup.A!.id,
        startDate: '2027-01-01',
        noticeDays: 30,
        currency: 'KRW',
        variables: {},
      },
      buyer,
    );
    expect(draft.status).toBe('draft');
    expect(draft.endDate).toBe('2027-12-31');
    expect(draft.autoRenew).toBe(true);
    expect(draft.renewalMonths).toBe(12);
    expect(draft.variables.warrantyPeriod).toBe('1년');
    expect(draft.version.no).toBe(1);
    expect(draft.version.clauses[0]!.text).toContain(`${sup.A!.name}(이하 "을")`);
    expect(draft.version.clauses[0]!.text).toContain('(주)테스트발주사');
    expect(draft.missing.sort()).toEqual(['contract.deliveryTerms', 'contract.paymentTerms']);
    expect(draft.version.clauses.some((c) => c.deviates)).toBe(false);
    const byCode = (d: typeof draft, code: string) => d.version.clauses.find((c) => c.code === code)!;

    await expect(svc.contracts.submit({ contractId: draft.id, reason: '신규 거래' }, buyer)).rejects.toThrow(
      /자리표시자/,
    );
    await expect(
      svc.contracts.update(
        { contractId: draft.id, clauseEdits: [{ op: 'remove', key: byCode(draft, 'CON-01').key }] },
        buyer,
      ),
    ).rejects.toThrow(/필수 조항/);

    const v2 = await svc.contracts.update(
      {
        contractId: draft.id,
        note: '지급 조건 반영, 해지 조항 제외',
        paymentTerms: '월말 마감 익월 말 현금',
        deliveryTerms: '갑 지정 창고 도착도',
        clauseEdits: [
          {
            op: 'edit',
            key: byCode(draft, 'QUA-02').key,
            body: '을은 납품일부터 {{var.warrantyPeriod}} 동안 하자를 보증한다.',
          },
          { op: 'remove', key: byCode(draft, 'TRM-02').key },
          {
            op: 'add',
            title: '금형 관리',
            body: '을은 갑 소유 금형을 선량한 관리자의 주의로 보관한다.',
            afterKey: byCode(draft, 'IP-01').key,
          },
        ],
      },
      buyer,
    );
    expect(v2.version.no).toBe(2);
    expect(v2.missing).toEqual([]);
    expect(v2.version.clauses.find((c) => c.title === '금형 관리')!.deviates).toBe(true);
    expect(byCode(v2, 'QUA-02').deviates).toBe(true);
    expect(byCode(v2, 'PAY-01').text).toContain('월말 마감 익월 말 현금');
    const d12 = await svc.contracts.diff({ contractId: draft.id }, buyer);
    expect(d12.diff.summary).toMatchObject({ added: 1, removed: 1, changed: 3 });
    expect(d12.diff.header.map((h) => h.field).sort()).toEqual(['deliveryTerms', 'paymentTerms']);

    // A no-op update keeps the version.
    const same = await svc.contracts.update({ contractId: draft.id, variables: { 미사용: 'x' } }, buyer);
    expect(same.version.no).toBe(2);

    const submitted = await svc.contracts.submit(
      { contractId: draft.id, reason: '신규 협력사 기본계약' },
      buyer,
    );
    expect(submitted.status).toBe('approving');
    await expect(svc.contracts.update({ contractId: draft.id, title: '바꿈' }, buyer)).rejects.toThrow(
      /결재/,
    );
    const approval = await svc.approvals.get(submitted.approval!.id, buyer);
    // No amount: the strictest line (manager + executive).
    expect(approval.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager', 'executive']);
    expect(approval.snapshot).toMatchObject({
      versionNo: 2,
      sha256: v2.version.sha256,
      supplier: sup.A!.name,
    });
    expect((approval.snapshot.deviations as unknown[]).length).toBe(2);
    await approveAll(approval.id);

    const signing = await svc.contracts.detail(draft.id, buyer);
    expect(signing.status).toBe('signing');
    expect(signing.signatures).toMatchObject([{ party: 'buyer', method: 'approval', versionNo: 2 }]);
    expect((await mails(draft.id)).some((m) => m.subject.startsWith('[계약 서명 요청]'))).toBe(true);

    // Portal: only the addressed supplier sees it, and only the sent text.
    const list = await svc.contracts.portalList(portalA);
    expect(list.find((c) => c.id === draft.id)).toMatchObject({
      actionNeeded: true,
      statusLabel: '서명 요청',
    });
    await expect(svc.contracts.portalGet(draft.id, portalB)).rejects.toThrow(/찾을 수 없/);
    const seen = await svc.contracts.portalGet(draft.id, portalA);
    expect(seen.versionNo).toBe(2);
    expect(JSON.stringify(seen)).not.toContain('"raw"');
    const quaKey = seen.clauses.find((c) => c.title === '하자 담보')!.key;
    await svc.contracts.portalRequestChanges(
      draft.id,
      {
        versionNo: 2,
        comments: [{ clauseKey: quaKey, body: '보증기간을 1년에서 6개월로 조정 요청합니다.' }],
      },
      portalA,
    );
    const cr = await svc.contracts.detail(draft.id, buyer);
    expect(cr.status).toBe('changes_requested');
    expect(cr.comments).toMatchObject([{ party: 'supplier', clauseTitle: '하자 담보' }]);

    // Buyer revises (v3) and re-submits; the approval shows what changed since v2 was sent.
    const v3 = await svc.contracts.update(
      { contractId: draft.id, note: '보증기간 6개월로 조정', variables: { warrantyPeriod: '6개월' } },
      buyer,
    );
    expect(v3.version.no).toBe(3);
    const re = await svc.contracts.submit({ contractId: draft.id, reason: '협력사 요청 반영' }, buyer);
    const reApproval = await svc.approvals.get(re.approval!.id, buyer);
    expect(reApproval.snapshot.changesSinceSent).toMatchObject({ fromVersion: 2, changed: 1 });
    await approveAll(reApproval.id);

    const toSign = await svc.contracts.portalGet(draft.id, portalA);
    expect(toSign.versionNo).toBe(3);
    await expect(
      svc.contracts.portalSign(
        draft.id,
        { versionNo: 3, sha256: v2.version.sha256, signerName: '김대표', agree: true },
        portalA,
      ),
    ).rejects.toThrow(/바뀌었습니다/);
    const signed = await svc.contracts.portalSign(
      draft.id,
      { versionNo: 3, sha256: toSign.sha256, signerName: '김대표', signerTitle: '대표이사', agree: true },
      portalA,
      { userAgent: 'vitest' },
    );
    expect(signed.status).toBe('active');
    expect(signed.signatures.map((s) => s.party).sort()).toEqual(['buyer', 'supplier']);
    const active = await svc.contracts.detail(draft.id, buyer);
    expect(active).toMatchObject({ status: 'active', signedVersion: 3, statusLabel: '체결 (발효 예정)' });
    expect((await mails(draft.id)).some((m) => m.subject.startsWith('[계약 체결]'))).toBe(true);

    // Clock: reminders against the notice deadline (auto-renewing), then the renewal itself.
    // (Counts are checked per contract: the shared test database may hold other contracts.)
    const notices = async () =>
      (await mails(draft.id)).filter((m) => m.subject.startsWith('[계약 갱신 통지 기한')).length;
    const deadline = addDays('2027-12-31', -30);
    await svc.contracts.tick(addDays(deadline, -25));
    expect(await notices()).toBe(1);
    await svc.contracts.tick(addDays(deadline, -24));
    expect(await notices()).toBe(1);
    await svc.contracts.tick(addDays(deadline, -5));
    expect(await notices()).toBe(2);
    await svc.contracts.tick('2028-01-01');
    const renewedRow = await svc.contracts.detail(draft.id, buyer);
    expect(renewedRow).toMatchObject({ endDate: '2028-12-31', renewalCount: 1, status: 'active' });

    // Amendment: replaces the signed contract once signed.
    const amend = await svc.contracts.derive(
      { contractId: draft.id, startDate: '2028-03-01' },
      'amendment',
      buyer,
    );
    expect(amend).toMatchObject({ relation: 'amendment', endDate: '2028-12-31', status: 'draft' });
    expect(amend.version.clauses.map((c) => c.title)).toEqual(active.version.clauses.map((c) => c.title));
    await expect(svc.contracts.derive({ contractId: draft.id }, 'renewal', buyer)).rejects.toThrow(/진행 중/);
    await svc.contracts.update({ contractId: amend.id, amount: 50_000_000, note: '연간 금액 명시' }, buyer);
    const amSub = await svc.contracts.submit({ contractId: amend.id, reason: '금액 명시' }, buyer);
    const amApproval = await svc.approvals.get(amSub.approval!.id, buyer);
    expect(amApproval.steps.map((s) => s.roleCode)).toEqual(['purchasing_manager']);
    await approveAll(amApproval.id);
    const amSeen = await svc.contracts.portalGet(amend.id, portalA);
    await svc.contracts.portalSign(
      amend.id,
      { versionNo: amSeen.versionNo, sha256: amSeen.sha256, signerName: '김대표', agree: true },
      portalA,
    );
    expect((await svc.contracts.detail(draft.id, buyer)).status).toBe('superseded');
    const amActive = await svc.contracts.detail(amend.id, buyer);
    expect(amActive.previous?.code).toBe(draft.code);

    const terminated = await svc.contracts.terminate(
      { contractId: amend.id, terminationDate: '2028-06-30', reason: '거래 종료 합의' },
      buyer,
    );
    expect(terminated).toMatchObject({
      status: 'terminated',
      terminationDate: '2028-06-30',
      autoRenew: false,
    });
    expect((await mails(amend.id)).some((m) => m.subject.startsWith('[계약 해지 통지]'))).toBe(true);
    await expect(svc.contracts.cancel({ contractId: amend.id, reason: '취소' }, buyer)).rejects.toThrow();
  });

  it('expires non-renewing contracts, rejects unsignable suppliers and manages the library', async () => {
    const nda = await svc.contracts.create(
      {
        templateCode: 'STD-NDA',
        supplierCode: (await svc.suppliers.get(sup.C!.id)).code,
        startDate: '2027-02-01',
        noticeDays: 30,
        currency: 'KRW',
        variables: { purpose: '신규 부품 공동 개발 검토' },
      },
      buyer,
    );
    expect(nda).toMatchObject({ endDate: '2030-01-31', autoRenew: false, missing: [] });
    expect(nda.version.clauses.find((c) => c.code === 'TRM-01')!.text).toContain(
      '기간이 끝나면 본 계약은 종료',
    );
    // Supplier C has no portal user: it could never sign.
    await expect(svc.contracts.submit({ contractId: nda.id, reason: 'NDA' }, buyer)).rejects.toThrow(
      /포털 계정/,
    );

    await db.update(contracts).set({ status: 'active' }).where(eq(contracts.id, nda.id));
    await svc.contracts.tick(addDays('2030-01-31', -6));
    expect((await mails(nda.id)).map((m) => m.subject)).toContain(`[계약 만료 6일 전] ${nda.title}`);
    const expiring = await svc.contracts.list(
      { expiringWithinDays: 3650, supplierId: sup.C!.id, page: 1, pageSize: 20 },
      buyer,
    );
    expect(expiring.items.map((c) => c.id)).toContain(nda.id);
    await svc.contracts.tick('2030-02-01');
    expect((await svc.contracts.detail(nda.id, buyer)).status).toBe('expired');
    const renewal = await svc.contracts.derive({ contractId: nda.id }, 'renewal', buyer);
    expect(renewal).toMatchObject({ startDate: '2030-02-01', endDate: '2033-01-31', relation: 'renewal' });
    await svc.contracts.cancel({ contractId: renewal.id, reason: '보류' }, buyer);

    // Library: new clause, revision bump, template from codes, contract without a template.
    const code = `TST-${run}`;
    const clause = await svc.contracts.saveClause(
      { code, title: '시험 조항', category: 'other', body: '{{supplier.name}}은 시험한다.' },
      buyer,
    );
    expect(clause.revision).toBe(1);
    const edited = await svc.contracts.saveClause(
      { clauseId: clause.id, body: '{{supplier.name}}은 자주 시험한다.' },
      buyer,
    );
    expect(edited.revision).toBe(2);
    const tpl = await svc.contracts.saveTemplate(
      { code: `TPL-${run}`, name: '시험 템플릿', kind: 'other', clauseCodes: ['GEN-01', code, 'DSP-01'] },
      buyer,
    );
    expect(tpl.clauses.map((c) => c.code)).toEqual(['GEN-01', code, 'DSP-01']);
    await svc.contracts.saveClause({ clauseId: clause.id, active: false }, buyer);
    await expect(
      svc.contracts.saveTemplate({ templateId: tpl.id, clauseCodes: ['GEN-01', code] }, buyer),
    ).rejects.toThrow(/사용 중지/);
    const adhoc = await svc.contracts.create(
      {
        supplierId: sup.B!.id,
        kind: 'other',
        clauseCodes: ['GEN-01', 'DSP-01'],
        startDate: '2027-01-01',
        endDate: null,
        noticeDays: 30,
        currency: 'KRW',
        variables: { court: '서울중앙지방법원' },
      },
      buyer,
    );
    expect(adhoc).toMatchObject({ endDate: null, autoRenew: false, missing: [] });
    // Mandatory binds only through a template.
    expect(adhoc.version.clauses.every((c) => !c.mandatory)).toBe(true);
    await expect(svc.contracts.update({ contractId: adhoc.id, autoRenew: true }, buyer)).rejects.toThrow(
      /기간이 없는/,
    );
  });
});
