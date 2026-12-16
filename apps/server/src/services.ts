import type { Db } from '@zaidentia/db';
import { AccountService } from './modules/account/preferences.js';
import { AnalyticsService } from './modules/analytics/analytics.service.js';
import { ApprovalService } from './modules/approvals/approval.service.js';
import { DelegationService } from './modules/approvals/delegation.service.js';
import { ContractService } from './modules/contracts/contract.service.js';
import { CarService } from './modules/evaluation/car.service.js';
import { EvaluationService } from './modules/evaluation/evaluation.service.js';
import { ImportService } from './modules/imports/import.service.js';
import { AvlService } from './modules/masterdata/avl.service.js';
import { BomService } from './modules/masterdata/bom.service.js';
import { ItemService } from './modules/masterdata/items.service.js';
import { SupplierService } from './modules/masterdata/suppliers.service.js';
import { AgendaService } from './modules/notifications/agenda.service.js';
import { NotificationService } from './modules/notifications/notification.service.js';
import { DocumentService } from './modules/onboarding/documents.service.js';
import { OnboardingService } from './modules/onboarding/onboarding.service.js';
import { PriceService } from './modules/pricing/price.service.js';
import { PoService } from './modules/procurement/po.service.js';
import { QualityService } from './modules/quality/quality.service.js';
import { EsgService } from './modules/risk/esg.service.js';
import { RiskService } from './modules/risk/risk.service.js';
import { AuctionService } from './modules/sourcing/auction.service.js';
import { RfxService } from './modules/sourcing/rfx.service.js';
import type { AppContext } from './platform/context.js';
import { deriveKey } from './platform/crypto.js';
import { FileStore, type FileStoreOptions } from './platform/files.js';

export interface Services {
  account: AccountService;
  suppliers: SupplierService;
  items: ItemService;
  bom: BomService;
  avl: AvlService;
  documents: DocumentService;
  onboarding: OnboardingService;
  imports: ImportService;
  approvals: ApprovalService;
  delegations: DelegationService;
  rfx: RfxService;
  auctions: AuctionService;
  contracts: ContractService;
  evaluations: EvaluationService;
  cars: CarService;
  orders: PoService;
  quality: QualityService;
  risk: RiskService;
  esg: EsgService;
  analytics: AnalyticsService;
  notifications: NotificationService;
  agenda: AgendaService;
  prices: PriceService;
  options: ServiceOptions;
}

export interface ServiceOptions {
  fieldKey: Buffer;
  fileLinkKey: Buffer;
  files: FileStoreOptions;
  portalUrl: string;
  publicUrl: string;
  /** Party "갑" in contracts. */
  companyName: string;
  /** Whether outgoing mail is configured (SMTP); otherwise links are handed to the user. */
  mailEnabled: boolean;
}

/** Options for tests and tools that run without a full AppContext. */
export function defaultServiceOptions(secret = 'test-secret-test-secret-test-secret'): ServiceOptions {
  return {
    fieldKey: deriveKey(secret, 'field-encryption'),
    fileLinkKey: deriveKey(secret, 'file-link'),
    files: { driver: 'db', maxBytes: 20 * 1024 * 1024 },
    portalUrl: 'http://localhost:3000',
    publicUrl: 'http://localhost:3000',
    companyName: '(주)테스트발주사', // i18n-ignore: test fixture company name (data)
    mailEnabled: false,
  };
}

export function serviceOptionsFrom(ctx: AppContext): ServiceOptions {
  const { config } = ctx;
  return {
    fieldKey: ctx.keys.field,
    fileLinkKey: ctx.keys.fileLink,
    files: {
      driver: config.FILE_STORAGE,
      dir: config.FILE_STORAGE_DIR,
      maxBytes: config.FILE_MAX_MB * 1024 * 1024,
    },
    portalUrl: config.portalUrl,
    publicUrl: config.PUBLIC_URL,
    companyName: config.COMPANY_NAME,
    mailEnabled: Boolean(config.SMTP_URL),
  };
}

export function createServices(db: Db, options: ServiceOptions = defaultServiceOptions()): Services {
  const fileStore = new FileStore(options.files);
  const documents = new DocumentService(db, fileStore);
  const bom = new BomService(db);
  const avl = new AvlService(db);
  const approvals = new ApprovalService(db);
  const prices = new PriceService(db);
  const cars = new CarService(db, fileStore, { portalUrl: options.portalUrl });
  const orders = new PoService(db, approvals, fileStore, {
    portalUrl: options.portalUrl,
    companyName: options.companyName,
  });
  const risk = new RiskService(db);
  const rfx = new RfxService(db, approvals, avl, bom, prices, { portalUrl: options.portalUrl });
  return {
    options,
    account: new AccountService(db),
    suppliers: new SupplierService(db),
    items: new ItemService(db),
    bom,
    avl,
    documents,
    onboarding: new OnboardingService(db, documents, {
      fieldKey: options.fieldKey,
      portalUrl: options.portalUrl,
    }),
    imports: new ImportService(db),
    approvals,
    delegations: new DelegationService(db),
    prices,
    rfx,
    auctions: new AuctionService(db, approvals, rfx, prices, { portalUrl: options.portalUrl }),
    contracts: new ContractService(db, approvals, {
      portalUrl: options.portalUrl,
      companyName: options.companyName,
    }),
    cars,
    evaluations: new EvaluationService(db, approvals, cars, { portalUrl: options.portalUrl }),
    orders,
    quality: new QualityService(db, fileStore, cars, orders, {
      portalUrl: options.portalUrl,
      companyName: options.companyName,
    }),
    risk,
    esg: new EsgService(db, fileStore, risk, {
      portalUrl: options.portalUrl,
      companyName: options.companyName,
    }),
    analytics: new AnalyticsService(db),
    notifications: new NotificationService(db),
    agenda: new AgendaService(db),
  };
}
