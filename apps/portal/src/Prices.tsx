import { Badge, createApi, PageHead, useLoad } from '@zaidentia/ui';

const api = createApi('portal');

interface Price {
  id: string;
  item: { code: string; name: string; spec: string | null };
  currency: string;
  unitPrice: number;
  uom: string;
  minQty: number;
  validFrom: string;
  validTo: string | null;
  leadTimeDays: number | null;
  moq: number | null;
  paymentTerms: string | null;
  state: 'current' | 'future' | 'expired' | 'superseded' | 'cancelled';
  stateLabel: string;
  daysToExpiry: number | null;
  sourceLabel: string;
  rfx: { code: string } | null;
  auction: { code: string } | null;
}

const TONE = {
  current: 'ok',
  future: 'info',
  expired: 'neutral',
  superseded: 'neutral',
  cancelled: 'neutral',
} as const;
const num = (n: number | null | undefined) =>
  n === null || n === undefined ? '-' : n.toLocaleString('ko-KR', { maximumFractionDigits: 4 });

/** Prices agreed with the buyer (from awards and contracts), current and of the last year. */
export function PricesPage() {
  const list = useLoad(() => api.get<{ items: Price[] }>('/prices'));
  const rows = list.data?.items ?? [];
  return (
    <>
      <PageHead
        title="단가"
        description="발주사와 합의된 품목별 단가입니다. 낙찰되면 자동으로 등록되며, 최근 1년 사이 만료된 단가도 함께 보여줍니다."
      />
      {list.error && <div className="notice error">{list.error}</div>}
      <div className="card" style={{ overflow: 'auto' }}>
        <table>
          <thead>
            <tr>
              <th>품목</th>
              <th className="num">단가</th>
              <th className="num">적용 수량</th>
              <th>기간</th>
              <th>상태</th>
              <th>근거</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <strong>{p.item.name}</strong>
                  <div className="small muted mono">
                    {p.item.code}
                    {p.item.spec ? ` · ${p.item.spec}` : ''}
                  </div>
                </td>
                <td className="num">
                  <strong>{num(p.unitPrice)}</strong>{' '}
                  <span className="small muted">
                    {p.currency}/{p.uom}
                  </span>
                </td>
                <td className="num small">{p.minQty ? `${num(p.minQty)} 이상` : '전체'}</td>
                <td className="small mono">
                  {p.validFrom} ~ {p.validTo ?? ''}
                </td>
                <td>
                  <Badge tone={p.daysToExpiry !== null && p.daysToExpiry <= 30 ? 'warn' : TONE[p.state]}>
                    {p.stateLabel}
                    {p.daysToExpiry !== null && p.daysToExpiry <= 30
                      ? ` · ${p.daysToExpiry === 0 ? '오늘 만료' : `${p.daysToExpiry}일 남음`}`
                      : ''}
                  </Badge>
                </td>
                <td className="small muted">
                  {p.sourceLabel}
                  {p.auction ? ` ${p.auction.code}` : p.rfx ? ` ${p.rfx.code}` : ''}
                </td>
              </tr>
            ))}
            {!list.loading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  합의된 단가가 없습니다.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
