import {
  ncrs,
  poLines,
  ppapElements,
  ppapFiles,
  ppapReviews,
  ppapSubmissions,
  purchaseOrders,
  rfxEvents,
  rfxLines,
  rfxQuoteLines,
  rfxQuotes,
  supplierApplications,
  supplierDocuments,
  supplierInvitations,
} from '@zaidentia/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { sourceVariants, tr } from '../i18n/content.js';
import { randomToken, sha256Hex } from '../platform/crypto.js';
import { nextNumber } from '../platform/numbering.js';
import { backdateApproval } from './flows.js';
import { power } from './programs.js';
import { addDays, at, type DemoContext, simplePdf, workday } from './util.js';

// ------------------------------------------------------------------------------- PPAP

type PpapStage = 'draft' | 'requested' | 'partial' | 'submitted' | 'approved' | 'interim' | 'resubmit';

interface PpapPlan {
  sup: string;
  item: string;
  level: 2 | 3 | 4;
  reason: 'new_part' | 'engineering_change' | 'tooling' | 'supplier_change' | 'process_change';
  rev: string;
  note: string;
  stage: PpapStage;
  /** Days since the request went out. */
  requested: number;
  /** Days until (negative: since) the due date. */
  due: number;
  comment?: string;
}

const PPAP_FILES: Record<number, string> = {
  1: 'drawing-ballooned.pdf',
  2: 'ECN-record.pdf',
  3: 'engineering-approval.pdf',
  4: 'DFMEA.pdf',
  5: 'process-flow.pdf',
  6: 'PFMEA.pdf',
  7: 'control-plan.pdf',
  8: 'MSA-GRR.pdf',
  9: 'dimensional-report.pdf',
  10: 'material-performance-test.pdf',
  11: 'initial-process-study-Ppk.pdf',
  12: 'lab-accreditation.pdf',
  13: 'AAR.pdf',
  17: 'customer-specific-requirements.pdf',
  18: 'PSW.pdf',
};

export async function seedPpap(ctx: DemoContext) {
  const { db } = ctx;
  const { quality } = ctx.svc;
  const lead = power(ctx, 'qa1');
  const plans: PpapPlan[] = [
    {
      sup: 'everwin',
      item: 'COVSET16',
      level: 3,
      reason: 'new_part',
      rev: 'A',
      note: tr('16형 신모델 커버 세트 양산 승인. 외관 한도견본과 색차(ΔE) 데이터 포함.'),
      stage: 'approved',
      requested: 150,
      due: 21,
    },
    {
      sup: 'jarl',
      item: 'HINGE14',
      level: 3,
      reason: 'tooling',
      rev: 'C',
      note: tr('MIM 금형 2벌 증설에 따른 승인. 토크 내구 30,000회 성적 필수.'),
      stage: 'approved',
      requested: 75,
      due: 21,
    },
    {
      sup: 'thermal',
      item: 'FAN60',
      level: 3,
      reason: 'process_change',
      rev: 'B',
      note: tr('베어링 공급처 이원화 건. 소음·수명(L10) 시험 성적 포함.'),
      stage: 'interim',
      requested: 40,
      due: 21,
      comment: tr('수명 시험(L10 1,000시간)이 진행 중이라 임시 승인합니다. 완료 성적서 제출 후 정식 승인.'),
    },
    {
      sup: 'saigon',
      item: 'BEZEL14',
      level: 3,
      reason: 'process_change',
      rev: 'D',
      note: tr('금형 온도 인터록 설치와 건조 조건 변경에 따른 재승인.'),
      stage: 'submitted',
      requested: 16,
      due: 5,
    },
    {
      sup: 'hefei',
      item: 'PNL14',
      level: 2,
      reason: 'engineering_change',
      rev: 'B',
      note: tr('백라이트 LED 사양 변경(색좌표 bin 축소). 광학 측정 데이터 제출.'),
      stage: 'partial',
      requested: 12,
      due: 9,
    },
    {
      sup: 'keytron',
      item: 'KBD-KR',
      level: 2,
      reason: 'engineering_change',
      rev: 'E',
      note: tr('키캡 인쇄 공법 변경(레이저 → 승화). 내마모 시험 성적 필수.'),
      stage: 'requested',
      requested: 25,
      due: -4,
    },
    {
      sup: 'bright',
      item: 'ADP65',
      level: 3,
      reason: 'supplier_change',
      rev: 'C',
      note: tr('트랜스포머 절연 테이프 공급처 원복에 따른 재승인. Hi-pot·리플 전수 데이터 제출.'),
      stage: 'resubmit',
      requested: 20,
      due: 10,
      comment: tr('초기 공정능력에 리플 측정값이 빠져 있습니다. 30개 이상 측정해 Ppk를 다시 제출해 주세요.'),
    },
    {
      sup: 'lumens',
      item: 'CAM',
      level: 3,
      reason: 'new_part',
      rev: 'A',
      note: tr('5MP IR 카메라 모듈 신규 승인.'),
      stage: 'draft',
      requested: 0,
      due: 21,
    },
  ];
  for (const p of plans) {
    const s = ctx.sup.get(p.sup)!;
    const item = ctx.item.get(p.item)!;
    const portal = ctx.portal(p.sup);
    // Requests that wait for a review or are not sent yet belong to the demo login.
    const sqe = p.stage === 'submitted' || p.stage === 'draft' ? power(ctx, 'admin') : lead;
    let ppap = await quality.createPpap(
      {
        supplier: s.id,
        item: item.id,
        level: p.level,
        reason: p.reason,
        drawingRevision: p.rev,
        requestNote: p.note,
      },
      sqe,
    );
    if (p.stage === 'draft') {
      ctx.live.add(ppap.id);
      continue;
    }
    ppap = await quality.requestPpap({ ppapId: ppap.id, dueDate: addDays(ctx.today, 14) }, sqe);
    const requestedOn = addDays(ctx.today, -p.requested);
    const upload = async (element: number, round: number) => {
      const name = PPAP_FILES[element];
      if (!name) {
        await quality.portalPpapNote(
          ppap.id,
          element,
          tr('샘플 5개를 특송으로 발송했습니다 (운송장은 메일로 공유).'),
          portal,
        );
        return;
      }
      await quality.portalPpapUpload(
        ppap.id,
        element,
        {
          data: simplePdf([
            `PPAP element ${element}`,
            tr(s.name),
            `${item.code} ${tr(item.name)}`,
            `Drawing rev. ${p.rev}`,
            `Round ${round}`,
          ]),
          name: round > 1 ? name.replace('.pdf', `-r${round}.pdf`) : name,
        },
        portal,
      );
    };
    const elements = ppap.elements.map((e) => e.element);
    if (p.stage === 'partial')
      for (const e of elements.slice(0, Math.ceil(elements.length / 2))) await upload(e, 1);
    let submittedOn: string | null = null;
    let decidedOn: string | null = null;
    if (!['requested', 'partial'].includes(p.stage)) {
      for (const e of elements) await upload(e, 1);
      await quality.portalPpapSubmit(ppap.id, { note: tr('1차 제출합니다.') }, portal);
      submittedOn = addDays(requestedOn, Math.min(12, Math.max(2, p.requested - 4)));
      if (p.stage !== 'submitted') {
        const weak = p.stage === 'approved' ? null : 11;
        const verdict = elements.map((element) => ({
          element,
          status: element === weak ? ('rejected' as const) : ('accepted' as const),
          comment: element === weak ? (p.comment ?? null) : null,
        }));
        decidedOn = addDays(submittedOn, 3);
        await quality.reviewPpap(
          {
            ppapId: ppap.id,
            decision: p.stage === 'approved' ? 'approved' : p.stage === 'interim' ? 'interim' : 'rejected',
            elements: verdict,
            comment: p.stage === 'approved' ? tr('전 요소 적합. 양산 승인합니다.') : (p.comment ?? null),
            interimUntil: p.stage === 'interim' ? addDays(ctx.today, 45) : undefined,
            dueDate: p.stage === 'resubmit' ? addDays(ctx.today, p.due) : undefined,
          },
          sqe,
        );
      }
    }
    // Move the request to its dates.
    const done = p.stage === 'approved' || p.stage === 'interim';
    await db
      .update(ppapSubmissions)
      .set({
        createdAt: at(addDays(requestedOn, -1), 15),
        requestedAt: at(requestedOn, 10, 15),
        dueDate: done ? addDays(requestedOn, 21) : addDays(ctx.today, p.due),
        ...(submittedOn ? { submittedAt: at(submittedOn, 16, 20) } : {}),
        ...(decidedOn ? { decidedAt: at(decidedOn, 11, 30) } : {}),
      })
      .where(eq(ppapSubmissions.id, ppap.id));
    if (submittedOn) {
      await db
        .update(ppapFiles)
        .set({ createdAt: at(addDays(submittedOn, -1), 14) })
        .where(eq(ppapFiles.ppapId, ppap.id));
      await db
        .update(ppapElements)
        .set({ submittedAt: at(submittedOn, 16, 20) })
        .where(
          and(
            eq(ppapElements.ppapId, ppap.id),
            inArray(ppapElements.status, ['submitted', 'accepted', 'rejected']),
          ),
        );
    }
    if (decidedOn) {
      await db
        .update(ppapElements)
        .set({ reviewedAt: at(decidedOn, 11, 30) })
        .where(and(eq(ppapElements.ppapId, ppap.id), inArray(ppapElements.status, ['accepted', 'rejected'])));
      await db
        .update(ppapReviews)
        .set({ createdAt: at(decidedOn, 11, 30) })
        .where(eq(ppapReviews.ppapId, ppap.id));
    }
    if (!done || p.stage === 'interim') ctx.live.add(ppap.id);
  }
}

// ------------------------------------------------------------------------- onboarding

export async function seedOnboarding(ctx: DemoContext) {
  const { db } = ctx;
  const { onboarding, documents } = ctx.svc;
  const buyer = power(ctx, 'buyerEms');
  const applicants: Array<{
    key: string;
    invited: number;
    bank: [string, string];
    intro: string;
    returned?: string;
  }> = [
    {
      key: 'bengaluru',
      invited: 16,
      bank: ['HDFC Bank, Bengaluru Main Branch', '5020-0048-112907'],
      intro: tr(
        'PCBA·박스빌드 EMS (SMT 12라인, 벵갈루루 2공장). 서버 보드와 네트워크 장비 조립 경험이 있으며 인도 내수 물량의 현지 생산(PLI 대상)을 제안드립니다.',
      ),
    },
    {
      key: 'hanoi',
      invited: 23,
      bank: ['Vietcombank, Bac Ninh Branch', '1021-000-487215'],
      intro: tr(
        '노트북 힌지·브라켓 프레스와 MIM 부품. 박닌 공장 프레스 42대(25~200톤), MIM 소결로 3기. 토크 내구 시험 설비 보유.',
      ),
      returned: tr(
        '통장 사본의 예금주가 법인명과 다릅니다(대표자 개인 명의). 법인 명의 계좌 확인서로 다시 제출해 주세요.',
      ),
    },
  ];
  for (const a of applicants) {
    const s = ctx.sup.get(a.key)!;
    if (!s.userId) continue;
    const portal = ctx.portal(a.key);
    const invitedOn = addDays(ctx.today, -a.invited);
    const [invitation] = await db
      .insert(supplierInvitations)
      .values({
        code: await nextNumber(db, 'supplier-invitation', { prefix: 'INV' }),
        tokenHash: sha256Hex(randomToken(32)),
        companyName: tr(s.name),
        bizRegNo: s.bizRegNo,
        contactName: tr(s.contact.name),
        email: `${s.contact.local}@${s.domain}`,
        message: tr('신규 소싱 후보로 검토하고 있습니다. 등록 신청서와 서류를 제출해 주세요.'),
        categoryIds: s.cats.map((c) => ctx.cat.get(c)!).filter(Boolean),
        supplierId: s.id,
        status: 'registered',
        expiresAt: at(addDays(invitedOn, 14), 23, 59),
        registeredAt: at(addDays(invitedOn, 2), 11, 12),
        registeredUserId: s.userId,
        invitedBy: buyer.userId,
        createdAt: at(invitedOn, 10, 5),
      })
      .returning({ id: supplierInvitations.id });
    const [application] = await db
      .insert(supplierApplications)
      .values({
        code: await nextNumber(db, 'supplier-application', { prefix: 'APP' }),
        supplierId: s.id,
        invitationId: invitation!.id,
        history: [
          { at: at(addDays(invitedOn, 2), 11, 12).toISOString(), status: 'draft', by: tr(s.contact.name) },
        ],
        createdAt: at(addDays(invitedOn, 2), 11, 12),
      })
      .returning({ id: supplierApplications.id });
    await onboarding.updateMyApplication(
      {
        bank: { bankName: a.bank[0], accountHolder: tr(s.name), accountNo: a.bank[1] },
        introduction: a.intro,
      },
      portal,
    );
    const put = (
      docType: 'business_license' | 'bank_account' | 'iso9001',
      title: string,
      extra: object = {},
    ) =>
      documents.upload(
        s.id,
        { docType, title, ...extra },
        {
          data: simplePdf([title, tr(s.name), `Registration No. ${s.bizRegNo}`]),
          name: `${docType.replace('_', '-')}.pdf`,
        },
        portal,
      );
    const license = await put('business_license', 'Certificate of Incorporation', { certNo: s.bizRegNo });
    await put('bank_account', 'Bank Account Confirmation');
    await put('iso9001', 'ISO 9001:2015 Certificate', {
      issuer: 'TUV Rheinland',
      issuedOn: addDays(ctx.today, -400),
      expiresOn: addDays(ctx.today, 695),
    });
    await onboarding.submitMyApplication(portal);
    const submittedOn = addDays(invitedOn, 5);
    await documents.review({ documentId: license.id, decision: 'verify' }, buyer);
    if (a.returned)
      await onboarding.decide(
        { applicationId: application!.id, decision: 'return', reason: a.returned },
        buyer,
      );
    // Dates of the steps above.
    const [row] = await db
      .select()
      .from(supplierApplications)
      .where(eq(supplierApplications.id, application!.id));
    const stamps = [
      at(addDays(invitedOn, 2), 11, 12),
      at(submittedOn, 15, 40),
      at(addDays(submittedOn, 3), 10, 20),
    ];
    await db
      .update(supplierApplications)
      .set({
        submittedAt: stamps[1],
        ...(a.returned ? { reviewedAt: stamps[2] } : {}),
        history: row!.history.map((h, i) => ({ ...h, at: (stamps[i] ?? stamps[2])!.toISOString() })),
      })
      .where(eq(supplierApplications.id, application!.id));
    await db
      .update(supplierDocuments)
      .set({ createdAt: at(addDays(submittedOn, -1), 17) })
      .where(eq(supplierDocuments.supplierId, s.id));
    ctx.live.add(application!.id);
    ctx.live.add(s.id);
  }

  // Invitations that are still out: a prospect the buyer registered, and a cold contact.
  const prospect = ctx.sup.get('topstar');
  if (prospect) {
    const { invitation } = await onboarding.invite(
      {
        companyName: tr(prospect.name),
        email: `${prospect.contact.local}@${prospect.domain}`,
        contactName: tr(prospect.contact.name),
        supplierId: prospect.id,
        categoryIds: prospect.cats.map((c) => ctx.cat.get(c)!).filter(Boolean),
        message: tr(
          'eDP·FFC 케이블 2원화 소싱 후보로 검토 중입니다. 등록을 마치면 견적 요청(RFQ)에 초대드리겠습니다.',
        ),
        validDays: 14,
      },
      power(ctx, 'buyerMech'),
    );
    await db
      .update(supplierInvitations)
      .set({ createdAt: at(addDays(ctx.today, -3), 14, 30) })
      .where(eq(supplierInvitations.id, invitation.id));
  }
  const cold = await onboarding.invite(
    {
      companyName: 'Chongqing Hongda Thermal Module Co., Ltd.',
      email: 'sales.kr@hongda-thermal.example',
      contactName: 'Zhou Min',
      categoryIds: [ctx.cat.get('CP-THM')!].filter(Boolean),
      message: tr('서버용 히트싱크·베이퍼 챔버 2원화 후보로 초대드립니다.'),
      validDays: 7,
    },
    power(ctx, 'buyerMech'),
  );
  // This one lapsed without an answer.
  await db
    .update(supplierInvitations)
    .set({ createdAt: at(addDays(ctx.today, -12), 9, 50), expiresAt: at(addDays(ctx.today, -5), 9, 50) })
    .where(eq(supplierInvitations.id, cold.invitation.id));
}

// -------------------------------------------------------------------------- open work

/** Orders, approvals and requests that are in flight on the day of the demo. */
export async function seedLiveWork(ctx: DemoContext) {
  const { db } = ctx;
  const { orders, approvals, quality, rfx, delegations } = ctx.svc;
  const mgr = ctx.staff.get('mgr')!.actor;
  const need = (days: number) => workday(addDays(ctx.today, days));
  const order = async (
    buyerKey: string,
    sup: string,
    lines: Array<[item: string, qty: number, lead: number]>,
    note?: string,
  ) => {
    const buyer = power(ctx, buyerKey);
    const po = await orders.create(
      {
        supplier: ctx.sup.get(sup)!.id,
        currency: ctx.sup.get(sup)!.currency,
        lines: lines.map(([item, qty, lead]) => ({
          item: ctx.item.get(item)!.id,
          qty,
          needDate: need(lead),
        })),
        note,
      },
      buyer,
    );
    return { po, buyer };
  };
  const submit = async (poId: string, buyer: ReturnType<typeof power>, reason: string, daysAgo: number) => {
    const po = await orders.submit({ poId, reason }, buyer);
    await backdateApproval(ctx, po.approvalRequestId!, addDays(ctx.today, -daysAgo), null);
    await db
      .update(purchaseOrders)
      .set({ createdAt: at(addDays(ctx.today, -daysAgo), 9, 20) })
      .where(eq(purchaseOrders.id, poId));
    return po.approvalRequestId!;
  };
  const approve = async (requestId: string) => {
    await approvals.decide({ requestId, decision: 'approve' }, mgr);
    const after = await approvals.get(requestId, mgr);
    if (after.status === 'pending')
      await approvals.decide({ requestId, decision: 'approve' }, ctx.staff.get('exec')!.actor);
  };

  // Waiting for the purchasing manager.
  const cpu = await order(
    'buyerSemi',
    'ridge',
    [
      ['CPU-M7', 9000, 56],
      ['CPU-M9', 2500, 56],
      ['CPU-S32', 1200, 70],
    ],
    tr('1분기 신모델 램프업 물량. 주차별 분할 납품 협의 예정.'),
  );
  ctx.live.add(cpu.po.id);
  ctx.live.add(
    await submit(
      cpu.po.id,
      cpu.buyer,
      tr('1분기 생산 계획(노트북 11,500대, 서버 600대) 반영. 단가는 연간 계약가 적용.'),
      1,
    ),
  );
  const pack = await order('buyerMech', 'greenpack', [
    ['PKG-NB', 24000, 14],
    ['BOX-NB', 24000, 14],
  ]);
  ctx.live.add(pack.po.id);
  ctx.live.add(await submit(pack.po.id, pack.buyer, tr('1월 출하분 포장재 정기 발주'), 0));

  // Past the manager, waiting for the executive.
  const memory = await order(
    'buyerSemi',
    'hanul',
    [
      ['RDIMM64', 2400, 35],
      ['RDIMM32', 3600, 35],
      ['SSDU2', 1000, 42],
    ],
    tr('서버 대형 수주(데이터센터 400랙) 대응 물량.'),
  );
  const memoryRequest = await submit(
    memory.po.id,
    memory.buyer,
    tr('데이터센터 수주 건 대응. 분기 고정가 적용, LTA 약정 물량 내.'),
    2,
  );
  await approvals.decide(
    { requestId: memoryRequest, decision: 'approve', comment: tr('LTA 약정 물량 범위 확인했습니다.') },
    mgr,
  );
  ctx.live.add(memory.po.id);
  ctx.live.add(memoryRequest);

  // Still a draft on the buyer's desk.
  const draft = await order(
    'buyerMech',
    'keytron',
    [
      ['KBD-KR', 6000, 30],
      ['KBD-US', 2500, 30],
      ['TPAD', 8500, 30],
    ],
    tr('키캡 인쇄 공법 변경 승인(PPAP) 이후 발주 예정'),
  );
  ctx.live.add(draft.po.id);

  // Issued, not yet acknowledged: one fresh, one past the acknowledgement date.
  const psu = await order('buyerMech', 'taoyuan', [
    ['PSU1400', 700, 35],
    ['PSU1100', 500, 35],
  ]);
  await approve(await submit(psu.po.id, psu.buyer, tr('서버 1월 생산분'), 2));
  await db
    .update(purchaseOrders)
    .set({ issuedAt: at(addDays(ctx.today, -1), 15, 10) })
    .where(eq(purchaseOrders.id, psu.po.id));
  ctx.live.add(psu.po.id);
  const cam = await order('admin', 'lumens', [['CAM', 9000, 30]]);
  const camRequest = await submit(cam.po.id, cam.buyer, tr('노트북 1월 생산분'), 8);
  await approve(camRequest);
  await backdateApproval(ctx, camRequest, addDays(ctx.today, -8), addDays(ctx.today, -7));
  await db
    .update(purchaseOrders)
    .set({ issuedAt: at(addDays(ctx.today, -7), 16, 30), ackDueDate: addDays(ctx.today, -4) })
    .where(eq(purchaseOrders.id, cam.po.id));
  ctx.live.add(cam.po.id);

  // Confirmed, and the supplier asks to move a delivery date.
  const thm = await order('admin', 'thermal', [
    ['THM14', 6000, 28],
    ['THM16', 2500, 28],
    ['FAN60', 4000, 35],
  ]);
  const thmRequest = await submit(thm.po.id, thm.buyer, tr('1월 생산분 방열 모듈'), 9);
  await approve(thmRequest);
  await backdateApproval(ctx, thmRequest, addDays(ctx.today, -9), addDays(ctx.today, -8));
  const portal = ctx.portal('thermal');
  const lines = await db
    .select()
    .from(poLines)
    .where(eq(poLines.poId, thm.po.id))
    .orderBy(asc(poLines.lineNo));
  const confirmed = await orders.portalConfirm(
    thm.po.id,
    { revision: 0, lines: lines.map((l) => ({ lineNo: l.lineNo, promisedDate: l.needDate })) },
    portal,
  );
  await orders.portalProposeChange(
    thm.po.id,
    {
      revision: confirmed.revision,
      reason: tr(
        '히트파이프 소재(무산소동) 입고가 1주 지연되어 16형 방열 모듈 납기 조정을 요청드립니다. 14형과 팬은 확약일대로 납품합니다.',
      ),
      changes: [
        { op: 'update', lineNo: lines[1]!.lineNo, promisedDate: workday(addDays(lines[1]!.needDate, 7)) },
      ],
    },
    portal,
  );
  await db
    .update(purchaseOrders)
    .set({ issuedAt: at(addDays(ctx.today, -8), 14), confirmedAt: at(addDays(ctx.today, -7), 10, 25) })
    .where(eq(purchaseOrders.id, thm.po.id));
  ctx.live.add(thm.po.id);

  // Cancelled after a plan change.
  const panel = await order('buyerEms', 'saehan', [['PNL16', 3000, 40]]);
  const panelRequest = await submit(panel.po.id, panel.buyer, tr('16형 2월 생산분 선발주'), 21);
  await approve(panelRequest);
  await backdateApproval(ctx, panelRequest, addDays(ctx.today, -21), addDays(ctx.today, -20));
  await orders.cancel(
    { poId: panel.po.id, reason: tr('16형 모델 생산 계획이 1개월 순연되어 취소합니다. 재발주 예정.') },
    panel.buyer,
  );
  await db
    .update(purchaseOrders)
    .set({ issuedAt: at(addDays(ctx.today, -20), 11), cancelledAt: at(addDays(ctx.today, -18), 9, 45) })
    .where(eq(purchaseOrders.id, panel.po.id));

  // The opened bezel RFQ goes up for award approval.
  const [bezel] = await db
    .select()
    .from(rfxEvents)
    .where(
      and(
        eq(rfxEvents.status, 'opened'),
        // i18n-ignore: looks up the RFQ sourcing.ts wrote, in whichever language it was written
        inArray(rfxEvents.title, sourceVariants('LCD 베젤 14형 국내 2원화 견적')),
      ),
    );
  const winner = ctx.sup.get('sejin');
  if (bezel && winner) {
    const quoted = await db
      .select({ lineId: rfxQuoteLines.rfxLineId })
      .from(rfxQuoteLines)
      .innerJoin(rfxQuotes, eq(rfxQuotes.id, rfxQuoteLines.quoteId))
      .innerJoin(rfxLines, eq(rfxLines.id, rfxQuoteLines.rfxLineId))
      .where(and(eq(rfxQuotes.rfxId, bezel.id), eq(rfxQuotes.supplierId, winner.id)));
    const proposed = await rfx.proposeAward(
      {
        rfxId: bezel.id,
        awards: quoted.map((q) => ({ lineId: q.lineId, supplierId: winner.id })),
        reason: tr(
          '최저가(Saigon Molding) 대비 4.5% 높으나 현 공급사의 외관 불량·납기 문제(시정조치 진행 중)를 고려해 국내 2원화 업체로 선정. 납기 3주, 금형 이관 가능. 물량 40% 배정 예정.',
        ),
      },
      power(ctx, 'buyerMech'),
    );
    if (proposed.approval) {
      await backdateApproval(ctx, proposed.approval.id, addDays(ctx.today, -1), null);
      ctx.live.add(proposed.approval.id);
    }
    ctx.live.add(bezel.id);
  }

  // Nonconformances raised by hand: one from the line (not yet issued), one from a customer return.
  const qa = power(ctx, 'qa2');
  const line = await quality.createNcr(
    {
      supplier: ctx.sup.get('keytron')!.id,
      item: ctx.item.get('KBD-US')!.id,
      source: 'process',
      title: tr('키보드 백라이트 FPC 커넥터 체결 불량'),
      description: tr(
        '노트북 조립 라인 기능검사에서 백라이트 미점등 14건 발생. FPC 커넥터 래치가 완전히 잠기지 않은 상태로 입고된 것으로 확인. 해당 로트 잔량 격리 중.',
      ),
      defectType: 'function',
      severity: 'major',
      lotNo: `KT-${ctx.today.slice(2, 4)}${ctx.today.slice(5, 7)}-B07`,
      affectedQty: 2500,
      defectQty: 14,
    },
    qa,
  );
  await db
    .update(ncrs)
    .set({ createdAt: at(addDays(ctx.today, -1), 16, 40) })
    .where(eq(ncrs.id, line.id));
  ctx.live.add(line.id);
  const field = await quality.createNcr(
    {
      supplier: ctx.sup.get('everwin')!.id,
      item: ctx.item.get('CCOV14')!.id,
      source: 'customer',
      title: tr('고객 개봉 불량: 팜레스트 아노다이징 얼룩'),
      description: tr(
        '대리점 개봉 검수에서 팜레스트(C 커버) 표면 얼룩 23대 접수. 아노다이징 후 봉공 처리 불량으로 추정. 회수·교체 비용 청구 예정.',
      ),
      defectType: 'appearance',
      severity: 'major',
      affectedQty: 4800,
      defectQty: 23,
      claimAmount: 6900,
      claimCurrency: 'USD',
      claimNote: tr('회수 물류비와 C 커버 교체 공임 (대당 USD 300)'),
    },
    qa,
  );
  await quality.issueNcr(
    {
      ncrId: field.id,
      request8d: false,
      message: tr('고객 반품 건입니다. 원인과 유출 경위를 회신해 주세요.'),
    },
    qa,
  );
  await db
    .update(ncrs)
    .set({ createdAt: at(addDays(ctx.today, -6), 10), issuedAt: at(addDays(ctx.today, -5), 14, 20) })
    .where(eq(ncrs.id, field.id));
  ctx.live.add(field.id);

  // The executive is travelling: the purchasing manager signs in his place this week.
  const exec = ctx.staff.get('exec')!;
  await delegations.create(
    {
      delegateId: ctx.staff.get('mgr')!.id,
      startsOn: ctx.today,
      endsOn: addDays(ctx.today, 4),
      reason: tr('해외 출장 (협력사 QBR, 타이베이·쿤산)'),
    },
    exec.actor,
  );
}
