import { group } from './binding.ts';

export const FINANCE_TOOLS = [
  group(() => import('../../_shared/tools/finance-tools.ts'), 'everyone', {
    manage_finance: (m, c) => m.createManageFinanceTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/contracts-tools.ts'), 'everyone', {
    manage_contracts: (m, c) => m.createManageContractsTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/my-hr-tools.ts'), 'everyone', {
    manage_my_hr: (m, c) => m.createManageMyHrTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/hr-tools.ts'), 'everyone', {
    manage_hr: (m, c) => m.createManageHrTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/stock-tools.ts'), 'everyone', {
    manage_stock: (m, c) => m.createManageStockTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/receiving-tools.ts'), 'everyone', {
    manage_receiving: (m, c) => m.createManageReceivingTool(c.userId, c.workspaceId, c.userJwt ?? null, c.onChunk),
  }),
  group(() => import('../../_shared/tools/sourcing-tools.ts'), 'everyone', {
    source_product: (m, c) => m.createSourceProductTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    create_purchase_order: (m, c) => m.createCreatePurchaseOrderTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    send_purchase_order: (m, c) => m.createSendPurchaseOrderTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
  }),
  group(() => import('../../_shared/tools/assessment-tools.ts'), 'everyone', {
    assess_project: (m, c) => m.createAssessProjectTool(c.userId, c.workspaceId, c.onChunk),
    get_project_assessment: (m, c) => m.createGetProjectAssessmentTool(c.userId, c.workspaceId, c.onChunk),
    assess_finance: (m, c) => m.createAssessFinanceTool(c.userId, c.workspaceId, c.onChunk),
    get_finance_assessment: (m, c) => m.createGetFinanceAssessmentTool(c.userId, c.workspaceId, c.onChunk),
    assess_property: (m, c) => m.createAssessPropertyTool(c.userId, c.workspaceId, c.onChunk),
    get_property_assessment: (m, c) => m.createGetPropertyAssessmentTool(c.userId, c.workspaceId, c.onChunk),
    list_assessment_actions: (m, c) => m.createListAssessmentActionsTool(c.userId, c.workspaceId, c.onChunk),
    apply_assessment_action: (m, c) => m.createApplyAssessmentActionTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/trip-expense-tools.ts'), 'everyone', {
    create_trip_card: (m, c) => m.createCreateTripCardTool(c.userId, c.workspaceId, c.onChunk),
    add_trip_expense: (m, c) => m.createAddTripExpenseTool(c.userId, c.workspaceId, c.today, c.onChunk),
    list_trip_cards: (m, c) => m.createListTripCardsTool(c.userId, c.workspaceId, c.onChunk),
    submit_trip_card: (m, c) => m.createSubmitTripCardTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/travel-tools.ts'), 'everyone', {
    search_flights: (m, c) => m.createSearchFlightsTool(c.userId, c.workspaceId, c.today, c.onChunk),
    add_flight_to_trip_card: (m, c) => m.createAddFlightToTripCardTool(c.userId, c.workspaceId, c.onChunk),
    list_my_trips: (m, c) => m.createListMyTripsTool(c.userId, c.workspaceId, c.today, c.onChunk),
    record_trip_booking: (m, c) => m.createRecordTripBookingTool(c.userId, c.workspaceId, c.onChunk),
  }),
  group(() => import('../../_shared/tools/expense-tools.ts'), 'everyone', {
    record_expense: (m, c) => m.createRecordExpenseTool(c.userId, c.workspaceId, c.onChunk),
    list_recent_expenses: (m, c) => m.createListExpensesTool(c.userId, c.workspaceId, c.onChunk),
    pay_expense: (m, c) => m.createPayExpenseTool(c.userId, c.workspaceId, c.onChunk),
    pay_bill_via_revolut: (m, c) => m.createPayBillViaRevolutTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    get_expense_payments: (m, c) => m.createGetExpensePaymentsTool(c.userId, c.workspaceId, c.onChunk),
    attach_expense_document: (m, c) => m.createAttachExpenseDocumentTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    file_foreign_purchase: (m, c) => m.createFileForeignPurchaseTool(c.userId, c.workspaceId, c.userJwt, c.onChunk),
    list_mydata_expenses: async (m, c) => m.createMydataExpensesTool(
      c.userId, c.workspaceId, c.userJwt, await c.typedText(), c.directToolName === 'list_mydata_expenses', c.onChunk,
    ),
  }),
  group(() => import('../../_shared/tools/company-assets-tools.ts'), 'everyone', {
    manage_company_assets: (m, c) => m.createManageCompanyAssetsTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
  group(() => import('../../_shared/tools/merchandise-tools.ts'), 'everyone', {
    manage_merchandise: (m, c) => m.createManageMerchandiseTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
  group(() => import('../../_shared/tools/supplier-sites-tools.ts'), 'everyone', {
    manage_supplier_sites: (m, c) => m.createManageSupplierSitesTool(c.userId, c.workspaceId, c.onChunk, c.userJwt),
  }),
];
