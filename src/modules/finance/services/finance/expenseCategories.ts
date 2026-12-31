import { supabase } from '@/integrations/supabase/client';
import { edgeError } from '@/utils/edgeError';
import type { ExpenseOverview, ExpenseCategorySuggestions } from './types/expense';

export const expenseCategoriesMethods = {
  /** Spend for one period against the one before it. Shares and movements are derived in SQL. */
  async expenseOverview(workspaceId: string, from: string, to: string): Promise<ExpenseOverview> {
    const { data, error } = await supabase.rpc('get_expense_overview' as never, {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    } as never);
    if (error) throw error;
    return data as unknown as ExpenseOverview;
  },

  /** Propose a category per supplier in the myAADE inlet. Writes NOTHING; apply commits. */
  async suggestExpenseCategories(workspaceId: string, limit = 60): Promise<ExpenseCategorySuggestions> {
    const { data, error } = await supabase.functions.invoke('finance-categorize-expenses', {
      body: { action: 'suggest', workspace_id: workspaceId, limit },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'Suggesting categories failed');
    return data as ExpenseCategorySuggestions;
  },

  /** Commit the reviewed decisions as durable supplier rules and re-file the inlet documents. */
  async applyExpenseCategoryRules(
    workspaceId: string,
    rules: Array<{
      issuer_key: string;
      scope_doc_type?: string | null;
      issuer_name?: string | null;
      category_key: string;
      decided_by?: 'ai' | 'manual' | 'fiscal_code' | 'kad';
      confidence?: number | null;
      rationale?: string | null;
    }>,
  ): Promise<{ rules_written: number; categories_created: number; docs_recategorised: number }> {
    const { data, error } = await supabase.functions.invoke('finance-categorize-expenses', {
      body: { action: 'apply', workspace_id: workspaceId, rules },
    });
    if (error) throw await edgeError(error);
    if (data && data.ok === false) throw new Error(data.error || 'Applying categories failed');
    return {
      rules_written: data?.rules_written ?? 0,
      categories_created: data?.categories_created ?? 0,
      docs_recategorised: data?.docs_recategorised ?? 0,
    };
  },
};
