import { currentLocale, type Locale } from '@zaidentia/shared/i18n';
import { SUPPLIER_STATUS_LABELS, type SupplierStatus } from '@zaidentia/shared/labels';
import {
  ApiError,
  applyLocale,
  Badge,
  createApi,
  fmtDateTime,
  LanguagePicker,
  PageHead,
  useLoad,
} from '@zaidentia/ui';
import { type ReactNode, useEffect, useState } from 'react';
import { Account } from './Account';
import { ApplicationPage } from './Application';
import { AuctionsPage } from './Auctions';
import { CarPage } from './Car';
import { ContractsPage } from './Contracts';
import { DocumentPanel, type PortalDoc } from './Documents';
import { EsgPage } from './Esg';
import { EvaluationsPage } from './Evaluations';
import { KpiPage } from './Kpi';
import { Login } from './Login';
import { HomePage, NotificationsPage } from './Notifications';
import { OrdersPage, ShipmentsPage } from './Orders';
import { PricesPage } from './Prices';
import { NcrPage, PpapPage } from './Quality';
import { Register } from './Register';
import { RfxPage } from './Rfx';
import { type ThemeMode, useThemeMode } from './theme';

const api = createApi('portal');
interface Me {
  id: string;
  email: string;
  name: string;
  supplierId: string | null;
  locale: Locale;
  loginId: string | null;
  mfaEnabled: boolean;
}
interface Contact {
  name: string;
  email?: string | null;
  phone?: string | null;
  title?: string | null;
  isPrimary: boolean;
}
interface Company {
  id: string;
  code: string;
  name: string;
  bizRegNo: string;
  ceoName: string | null;
  status: SupplierStatus;
  grade: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  currency: string;
  createdAt: string;
  contacts: (Contact & { id: string })[];
  categories: { id: string; code: string; name: string }[];
}

const STATUS_TONE: Record<SupplierStatus, 'ok' | 'warn' | 'bad' | 'info' | 'neutral'> = {
  prospect: 'neutral',
  pending: 'info',
  approved: 'ok',
  suspended: 'warn',
  blocked: 'bad',
};

export function App() {
  if (window.location.pathname.startsWith('/portal/register')) {
    return <Register onDone={() => window.location.assign('/portal/')} />;
  }
  return <SignedInApp />;
}

function SignedInApp() {
  const me = useLoad(() =>
    api.get<Me>('/me').catch((err: unknown) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) return null;
      throw err;
    }),
  );
  if (me.loading && !me.data) return null;
  if (me.error) return <div className="login notice error">{me.error}</div>;
  if (!me.data) return <Login onSignedIn={() => void me.reload()} />;
  // Screens follow the account's language (ADR-0027).
  applyLocale(me.data.locale);
  return <Portal me={me.data} />;
}

function Portal({ me }: { me: Me }) {
  const company = useLoad(() => api.get<Company>('/company'));
  // Mail links point at /portal/?rfx=<id>.
  const [rfxId, setRfxId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('rfx'),
  );
  const [auctionId, setAuctionId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('auction'),
  );
  const [contractId, setContractId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('contract'),
  );
  const [evaluationId, setEvaluationId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('evaluation'),
  );
  const [carId, setCarId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('car'),
  );
  const [poId, setPoId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('po'),
  );
  const [ncrId, setNcrId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('ncr'),
  );
  const [ppapId, setPpapId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('ppap'),
  );
  const [esgId, setEsgId] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get('esg'),
  );
  const [chosen, setPage] = useState<Page | null>(
    esgId
      ? 'esg'
      : ncrId
        ? 'ncr'
        : ppapId
          ? 'ppap'
          : poId
            ? 'orders'
            : rfxId
              ? 'rfx'
              : auctionId
                ? 'auctions'
                : contractId
                  ? 'contracts'
                  : evaluationId
                    ? 'evaluations'
                    : carId
                      ? 'car'
                      : null,
  );
  const c0 = company.data;
  // Suppliers still onboarding land on their application; the others on their to-do list.
  const page: Page =
    chosen ?? (c0 && (c0.status === 'prospect' || c0.status === 'pending') ? 'application' : 'home');
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .get<{ unread: number }>('/notifications/unread')
        .then((r) => alive && setUnread(r.unread))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);
  /** Opens the page of a document a notification or to-do refers to. */
  const openRelated = (type: string, id: string | null): boolean => {
    const go = (p: Page, param?: string, set?: (v: string | null) => void) => {
      if (set && id) set(id);
      setPage(p);
      window.history.replaceState(null, '', param && id ? `/portal/?${param}=${id}` : '/portal/');
      return true;
    };
    switch (type) {
      case 'rfx':
        return go('rfx', 'rfx', setRfxId);
      case 'auction':
        return go('auctions', 'auction', setAuctionId);
      case 'contract':
        return go('contracts', 'contract', setContractId);
      case 'purchase_order':
        return go('orders', 'po', setPoId);
      case 'ncr':
        return go('ncr', 'ncr', setNcrId);
      case 'ppap':
        return go('ppap', 'ppap', setPpapId);
      case 'car':
        return go('car', 'car', setCarId);
      case 'evaluation_scorecard':
        return go('evaluations', 'evaluation', setEvaluationId);
      case 'esg_response':
        return go('esg', 'esg', setEsgId);
      case 'supplier_document':
        return go('documents');
      case 'supplier_application':
      case 'supplier_invitation':
        return go('application');
      default:
        return false;
    }
  };
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const c = company.data;
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand">
          <div className="brand-mark">Z</div>
          <div>
            협력사 포털
            <small>{c?.name ?? ''}</small>
          </div>
        </div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'home' ? 'page' : undefined}
          onClick={() => setPage('home')}
        >
          홈 (할 일)
        </button>
        <button
          type="button"
          className="nav-item nav-with-count"
          aria-current={page === 'notifications' ? 'page' : undefined}
          onClick={() => setPage('notifications')}
        >
          알림
          {unread ? (
            <span className="nav-count">
              <span aria-hidden="true">{unread > 99 ? '99+' : unread}</span>
              <span className="sr-only">읽지 않은 알림 {unread}건</span>
            </span>
          ) : null}
        </button>
        <div className="nav-label">거래</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'rfx' ? 'page' : undefined}
          onClick={() => {
            setRfxId(null);
            setPage('rfx');
          }}
        >
          견적 요청
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'auctions' ? 'page' : undefined}
          onClick={() => {
            setAuctionId(null);
            setPage('auctions');
          }}
        >
          역경매
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'contracts' ? 'page' : undefined}
          onClick={() => {
            setContractId(null);
            setPage('contracts');
          }}
        >
          계약
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'prices' ? 'page' : undefined}
          onClick={() => setPage('prices')}
        >
          단가
        </button>
        <div className="nav-label">납품</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'orders' ? 'page' : undefined}
          onClick={() => {
            setPoId(null);
            setPage('orders');
          }}
        >
          발주
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'shipments' ? 'page' : undefined}
          onClick={() => setPage('shipments')}
        >
          출하
        </button>
        <div className="nav-label">성과 관리</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'kpi' ? 'page' : undefined}
          onClick={() => setPage('kpi')}
        >
          성과 지표
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'evaluations' ? 'page' : undefined}
          onClick={() => {
            setEvaluationId(null);
            setPage('evaluations');
          }}
        >
          평가 결과
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'car' ? 'page' : undefined}
          onClick={() => {
            setCarId(null);
            setPage('car');
          }}
        >
          시정조치
        </button>
        <div className="nav-label">품질</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'ncr' ? 'page' : undefined}
          onClick={() => {
            setNcrId(null);
            setPage('ncr');
          }}
        >
          부적합(NCR)
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'ppap' ? 'page' : undefined}
          onClick={() => {
            setPpapId(null);
            setPage('ppap');
          }}
        >
          초도품 승인(PPAP)
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'esg' ? 'page' : undefined}
          onClick={() => {
            setEsgId(null);
            setPage('esg');
          }}
        >
          ESG 자가진단
        </button>
        <div className="nav-label">우리 회사</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'application' ? 'page' : undefined}
          onClick={() => setPage('application')}
        >
          등록 신청
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'documents' ? 'page' : undefined}
          onClick={() => setPage('documents')}
        >
          서류
        </button>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'company' ? 'page' : undefined}
          onClick={() => setPage('company')}
        >
          회사 정보
        </button>
        <div className="nav-label">내 계정</div>
        <button
          type="button"
          className="nav-item"
          aria-current={page === 'account' ? 'page' : undefined}
          onClick={() => setPage('account')}
        >
          계정 보안
        </button>
        <div className="side-foot">
          <strong>{me.name}</strong>
          {me.loginId ?? me.email}
          <div style={{ marginTop: 8 }}>
            <button type="button" className="btn sm" onClick={() => void api.logout()}>
              로그아웃
            </button>
          </div>
          <ThemePicker />
          <LanguagePicker
            className="lang-pick"
            value={currentLocale()}
            onChange={(locale) => void changeLanguage(locale)}
          />
        </div>
      </aside>
      <main className="main">
        {page === 'home' ? (
          <HomePage
            companyName={c?.name ?? ''}
            onOpen={openRelated}
            onShowNotifications={() => setPage('notifications')}
          />
        ) : page === 'notifications' ? (
          <NotificationsPage onOpen={openRelated} onUnreadChange={setUnread} />
        ) : page === 'rfx' ? (
          <RfxPage
            openId={rfxId}
            onOpen={(id) => {
              setRfxId(id);
              window.history.replaceState(null, '', id ? `/portal/?rfx=${id}` : '/portal/');
            }}
          />
        ) : page === 'auctions' ? (
          <AuctionsPage
            openId={auctionId}
            onOpen={(id) => {
              setAuctionId(id);
              window.history.replaceState(null, '', id ? `/portal/?auction=${id}` : '/portal/');
            }}
          />
        ) : page === 'contracts' ? (
          <ContractsPage
            openId={contractId}
            onOpen={(id) => {
              setContractId(id);
              window.history.replaceState(null, '', id ? `/portal/?contract=${id}` : '/portal/');
            }}
          />
        ) : page === 'kpi' ? (
          <KpiPage />
        ) : page === 'evaluations' ? (
          <EvaluationsPage
            openId={evaluationId}
            onOpen={(id) => {
              setEvaluationId(id);
              window.history.replaceState(null, '', id ? `/portal/?evaluation=${id}` : '/portal/');
            }}
            onOpenCar={(id) => {
              setCarId(id);
              setPage('car');
              window.history.replaceState(null, '', `/portal/?car=${id}`);
            }}
          />
        ) : page === 'car' ? (
          <CarPage
            openId={carId}
            onOpen={(id) => {
              setCarId(id);
              window.history.replaceState(null, '', id ? `/portal/?car=${id}` : '/portal/');
            }}
          />
        ) : page === 'orders' ? (
          <OrdersPage
            openId={poId}
            onOpen={(id) => {
              setPoId(id);
              window.history.replaceState(null, '', id ? `/portal/?po=${id}` : '/portal/');
            }}
          />
        ) : page === 'ncr' ? (
          <NcrPage
            openId={ncrId}
            onOpen={(id) => {
              setNcrId(id);
              window.history.replaceState(null, '', id ? `/portal/?ncr=${id}` : '/portal/');
            }}
            onOpenCar={(id) => {
              setCarId(id);
              setPage('car');
              window.history.replaceState(null, '', `/portal/?car=${id}`);
            }}
            onOpenPo={(id) => {
              setPoId(id);
              setPage('orders');
              window.history.replaceState(null, '', `/portal/?po=${id}`);
            }}
          />
        ) : page === 'ppap' ? (
          <PpapPage
            openId={ppapId}
            onOpen={(id) => {
              setPpapId(id);
              window.history.replaceState(null, '', id ? `/portal/?ppap=${id}` : '/portal/');
            }}
          />
        ) : page === 'esg' ? (
          <EsgPage
            openId={esgId}
            onOpen={(id) => {
              setEsgId(id);
              window.history.replaceState(null, '', id ? `/portal/?esg=${id}` : '/portal/');
            }}
          />
        ) : page === 'shipments' ? (
          <ShipmentsPage
            onOpenPo={(id) => {
              setPoId(id);
              setPage('orders');
              window.history.replaceState(null, '', `/portal/?po=${id}`);
            }}
          />
        ) : page === 'prices' ? (
          <PricesPage />
        ) : page === 'account' ? (
          <Account loginId={me.loginId} mfaEnabled={me.mfaEnabled} />
        ) : page === 'application' ? (
          <ApplicationPage onStatusChange={() => void company.reload()} />
        ) : page === 'documents' ? (
          <DocumentsPage />
        ) : (
          <>
            <PageHead
              title="회사 정보"
              description="발주사에 등록된 우리 회사 정보입니다. 연락처와 담당자는 직접 최신으로 유지해 주세요."
              actions={
                c &&
                !editing && (
                  <button type="button" className="btn primary" onClick={() => setEditing(true)}>
                    연락처·담당자 수정
                  </button>
                )
              }
            />
            {company.error && <div className="notice error">{company.error}</div>}
            {notice && <div className="notice success">{notice}</div>}
            {c && !editing && <CompanyView c={c} />}
            {c && editing && (
              <CompanyEdit
                c={c}
                onCancel={() => setEditing(false)}
                onSaved={(next) => {
                  company.setData(next);
                  setEditing(false);
                  setNotice('저장했습니다. 변경 내용은 발주사 담당자에게 바로 보입니다.');
                }}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

type Page =
  | 'home'
  | 'notifications'
  | 'company'
  | 'account'
  | 'application'
  | 'documents'
  | 'rfx'
  | 'prices'
  | 'auctions'
  | 'contracts'
  | 'evaluations'
  | 'car'
  | 'orders'
  | 'shipments'
  | 'ncr'
  | 'ppap'
  | 'esg'
  | 'kpi';

function DocumentsPage() {
  const docs = useLoad(() => api.get<{ items: PortalDoc[] }>('/documents'));
  const expiring = (docs.data?.items ?? []).filter((d) => d.expiry === 'expiring' || d.expiry === 'expired');
  return (
    <>
      <PageHead
        title="서류"
        description="사업자등록증, 통장 사본, 인증서 등 제출 서류입니다. 인증서는 만료 전에 갱신본을 올려 주세요."
      />
      {docs.error && <div className="notice error">{docs.error}</div>}
      {expiring.length > 0 && (
        <div className="notice error">
          만료되었거나 60일 안에 만료되는 서류가 {expiring.length}건 있습니다:{' '}
          {expiring.map((d) => d.docTypeLabel).join(', ')}
        </div>
      )}
      {docs.data && <DocumentPanel docs={docs.data.items} onChanged={() => void docs.reload()} />}
    </>
  );
}

function CompanyView({ c }: { c: Company }) {
  return (
    <div className="grid-2">
      <div className="card card-pad">
        <h2>기본 정보</h2>
        <table>
          <tbody>
            <Row label="상호">{c.name}</Row>
            <Row label="협력사 코드">
              <span className="mono">{c.code}</span>
            </Row>
            <Row label="사업자등록번호">
              <span className="mono">{c.bizRegNo.replace(/^(\d{3})(\d{2})(\d{5})$/, '$1-$2-$3')}</span>
            </Row>
            <Row label="대표자">{c.ceoName ?? '-'}</Row>
            <Row label="거래 상태">
              <Badge tone={STATUS_TONE[c.status]}>{SUPPLIER_STATUS_LABELS[c.status]}</Badge>
            </Row>
            <Row label="거래 통화">{c.currency}</Row>
            <Row label="등록일">{fmtDateTime(c.createdAt)}</Row>
          </tbody>
        </table>
        <p className="small muted">상호·사업자번호·거래 상태 변경은 발주사 구매 담당자에게 요청하세요.</p>
      </div>
      <div className="card card-pad">
        <h2>연락처</h2>
        <table>
          <tbody>
            <Row label="주소">{c.address ?? '-'}</Row>
            <Row label="대표 전화">{c.phone ?? '-'}</Row>
            <Row label="대표 이메일">{c.email ?? '-'}</Row>
            <Row label="웹사이트">{c.website ?? '-'}</Row>
          </tbody>
        </table>
        <h2 style={{ marginTop: 18 }}>공급 품목군</h2>
        <div className="row">
          {c.categories.length ? (
            c.categories.map((cat) => <Badge key={cat.id}>{cat.name}</Badge>)
          ) : (
            <span className="small muted">등록된 품목군이 없습니다.</span>
          )}
        </div>
      </div>
      <div className="card" style={{ gridColumn: '1 / -1', overflow: 'auto' }}>
        <div className="card-pad" style={{ paddingBottom: 8 }}>
          <h2 style={{ margin: 0 }}>담당자</h2>
        </div>
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>직책</th>
              <th>이메일</th>
              <th>전화</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {c.contacts.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td>
                <td className="small">{p.title ?? '-'}</td>
                <td className="small">{p.email ?? '-'}</td>
                <td className="small">{p.phone ?? '-'}</td>
                <td>{p.isPrimary && <Badge tone="info">대표</Badge>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!c.contacts.length && <div className="empty">등록된 담당자가 없습니다.</div>}
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <td className="muted small" style={{ width: 130 }}>
        {label}
      </td>
      <td>{children}</td>
    </tr>
  );
}

const blank = (v: string) => (v.trim() === '' ? null : v.trim());

function CompanyEdit({
  c,
  onCancel,
  onSaved,
}: {
  c: Company;
  onCancel: () => void;
  onSaved: (c: Company) => void;
}) {
  const [address, setAddress] = useState(c.address ?? '');
  const [phone, setPhone] = useState(c.phone ?? '');
  const [email, setEmail] = useState(c.email ?? '');
  const [website, setWebsite] = useState(c.website ?? '');
  const [contacts, setContacts] = useState<Contact[]>(
    c.contacts.map(({ id: _id, ...rest }) => ({ ...rest })),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const patch = (i: number, field: keyof Contact, value: string | boolean) =>
    setContacts((cs) =>
      cs.map((x, j) => {
        if (field === 'isPrimary') return { ...x, isPrimary: j === i ? Boolean(value) : false };
        return j === i ? { ...x, [field]: value } : x;
      }),
    );

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.patch<Company>('/company', {
        address: blank(address),
        phone: blank(phone),
        email: blank(email),
        website: blank(website),
        contacts: contacts
          .filter((x) => x.name.trim())
          .map((x) => ({
            name: x.name.trim(),
            title: x.title?.trim() || undefined,
            email: x.email?.trim() || undefined,
            phone: x.phone?.trim() || undefined,
            isPrimary: x.isPrimary,
          })),
      });
      onSaved(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card card-pad" style={{ maxWidth: 900 }}>
      {error && <div className="notice error">{error}</div>}
      <div className="form" style={{ gridTemplateColumns: '1fr 1fr' }}>
        <label style={{ gridColumn: '1 / -1' }}>
          주소
          <input className="input" value={address} onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label>
          대표 전화
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </label>
        <label>
          대표 이메일
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label style={{ gridColumn: '1 / -1' }}>
          웹사이트
          <input
            className="input"
            placeholder="https://"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </label>
      </div>
      <h2 style={{ marginTop: 20 }}>담당자</h2>
      <div style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>이름</th>
              <th>직책</th>
              <th>이메일</th>
              <th>전화</th>
              <th>대표</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {contacts.map((x, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: editable rows without ids
              <tr key={i}>
                <td>
                  <input
                    className="input"
                    value={x.name}
                    onChange={(e) => patch(i, 'name', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    value={x.title ?? ''}
                    onChange={(e) => patch(i, 'title', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    value={x.email ?? ''}
                    onChange={(e) => patch(i, 'email', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    className="input"
                    value={x.phone ?? ''}
                    onChange={(e) => patch(i, 'phone', e.target.value)}
                  />
                </td>
                <td>
                  <input
                    type="radio"
                    name="primary"
                    checked={x.isPrimary}
                    onChange={() => patch(i, 'isPrimary', true)}
                    aria-label="대표 담당자"
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="btn sm danger"
                    onClick={() => setContacts((cs) => cs.filter((_, j) => j !== i))}
                  >
                    삭제
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn sm"
          onClick={() => setContacts((cs) => [...cs, { name: '', isPrimary: cs.length === 0 }])}
        >
          담당자 추가
        </button>
        <span className="spacer" />
        <button type="button" className="btn" onClick={onCancel}>
          취소
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
          저장
        </button>
      </div>
    </div>
  );
}

const THEMES: { value: ThemeMode; label: string }[] = [
  { value: 'system', label: '시스템' },
  { value: 'light', label: '라이트' },
  { value: 'dark', label: '다크' },
];

/** Saves the account's language and reloads, so every screen and server text follows it. */
async function changeLanguage(locale: Locale) {
  await api.put('/account/preferences', { locale }).catch(() => undefined);
  applyLocale(locale);
  window.location.reload();
}

function ThemePicker() {
  const [mode, setMode] = useThemeMode();
  return (
    <fieldset className="theme-pick" style={{ marginTop: 10 }}>
      <legend className="sr-only">화면 테마</legend>
      {THEMES.map((t) => (
        <button key={t.value} type="button" aria-pressed={mode === t.value} onClick={() => setMode(t.value)}>
          {t.label}
        </button>
      ))}
    </fieldset>
  );
}
