import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { creditDescription } from '@/utils/creditDescription';
import { formatDate as formatDateValue } from '@/utils/datetime';
import { formatNumber } from '@/utils/decimal';
import { ArrowDown, ArrowUp, Coins, ReceiptText, RefreshCw, X } from 'lucide-react';
import { HubEmptyState } from '@/components/core/hub';
import { FilterBar, useFilterValues, type DateRangeValue, type FilterGroupDef } from '@/components/core/filters';
import { Card, CardContent } from '@/components/core/ui/card';
import { Button } from '@/components/core/ui/button';
import { directionTone } from '@/utils/statusTone';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import { TablePagination, TABLE_PAGE_SIZE } from '@/components/core/ui/table-pagination';
import { useAuth } from '@/contexts/AuthContext';
import { CreditsService, type CreditTransaction } from '@/services/credits.service';

const creditsService = new CreditsService();

type Transaction = CreditTransaction;

const FILTER_GROUPS: FilterGroupDef[] = [{
  key: 'transactions', label: 'Transactions', icon: ReceiptText,
  fields: [
    { key: 'q', label: 'Search', type: 'text' },
    { key: 'type', label: 'Type', type: 'multi', options: [
      { value: 'purchase', label: 'Purchase' },
      { value: 'monthly_grant', label: 'Monthly Grant' },
      { value: 'bonus', label: 'Bonus' },
      { value: 'refund', label: 'Refund' },
      { value: 'debit', label: 'Debit' },
      { value: 'deduction', label: 'Deduction' },
      { value: 'admin_adjustment', label: 'Admin Adjustment' },
    ] },
    { key: 'created', label: 'Date', type: 'dateRange' },
  ],
}];

export const BillingHistoryTab: React.FC = () => {
  const { user } = useAuth();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [loading, setLoading] = useState(true);
  // Server-side paging: getTransactions() only ever returns one page, so paging client-side over
  // its result would have made every row past the first page unreachable.
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const { values: filters, setValues: setFilters } = useFilterValues();
  const [oldestFirst, setOldestFirst] = useState(false);
  const filtered = Object.keys(filters).length > 0;

  const userId = user?.id;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!userId) return;
    let live = true;
    setLoading(true);
    const range = (filters.created ?? {}) as DateRangeValue;
    const timer = setTimeout(async () => {
      try {
        const { data, count } = await creditsService.getTransactions(TABLE_PAGE_SIZE, (page - 1) * TABLE_PAGE_SIZE, {
          types: filters.type as string[] | undefined,
          search: filters.q as string | undefined,
          from: range.from,
          to: range.to,
          oldestFirst,
        });
        if (!live) return;
        setTransactions(data);
        setTotal(count);
        setLoadError(null);
      } catch (error) {
        if (live) setLoadError((error as Error).message);
      } finally {
        if (live) setLoading(false);
      }
    }, filters.q ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [userId, page, filters, oldestFirst, attempt]);

  const formatDate = (dateString: string) => formatDateValue(dateString, { withTime: true });

  // Money-in (purchase / refund / bonus / monthly_grant) vs money-out (debit / deduction)
  // is decided by the sign of the amount — the transaction_type is only the label.
  const getTransactionBadge = (t: Transaction) => {
    const isCredit = Number(t.amount ?? 0) >= 0;
    const label = (t.transaction_type || (isCredit ? 'credit' : 'debit')).replace(/_/g, ' ');
    return (
      <span className={`text-xs capitalize ${directionTone(isCredit ? 'in' : 'out')}`}>{label}</span>
    );
  };

  return (
    <div className="space-y-4">
      <FilterBar groups={FILTER_GROUPS} values={filters} onChange={(next) => { setFilters(next); setPage(1); }}
        searchPlaceholder="Search description" title="Filter transactions" />
      <Card>
        <CardContent className="p-0">
        {loading ? (
          <div className="text-center py-8 text-muted-foreground">Loading transactions...</div>
        ) : loadError ? (
          <HubEmptyState variant="error" title="Could not load your transactions" description={loadError}
            action={<Button variant="outline" onClick={() => setAttempt((n) => n + 1)}><RefreshCw />Retry</Button>} />
        ) : transactions.length === 0 && filtered ? (
          <HubEmptyState variant="filtered" icon={ReceiptText} title="No transactions match" description="Your search or filters excluded every transaction."
            action={<Button variant="outline" onClick={() => { setFilters({}); setPage(1); }}><X />Clear Filters</Button>} />
        ) : transactions.length === 0 ? (
          <HubEmptyState
            icon={ReceiptText}
            title="No transactions yet"
            description="Purchase credits or subscribe to get started."
            action={<Button asChild variant="outline"><Link to="/profile?tab=credits"><Coins />Buy Credits</Link></Button>}
          />
        ) : (
          <div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead aria-sort={oldestFirst ? 'ascending' : 'descending'}>
                    <button type="button" className="inline-flex items-center gap-1.5 hover:underline"
                      title={oldestFirst ? 'Oldest first' : 'Newest first'}
                      onClick={() => { setOldestFirst((v) => !v); setPage(1); }}>
                      Date {oldestFirst ? <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" /> : <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Balance After</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map((transaction) => (
                  <TableRow key={transaction.id}>
                    <TableCell className="font-medium">
                      {formatDate(transaction.created_at)}
                    </TableCell>
                    <TableCell>{getTransactionBadge(transaction)}</TableCell>
                    <TableCell className="max-w-xs truncate" title={creditDescription(transaction.description)}>
                      {creditDescription(transaction.description)}
                    </TableCell>
                    <TableCell
                      className={`text-right font-semibold ${directionTone(
                        Number(transaction.amount ?? 0) >= 0 ? 'in' : 'out',
                      )}`}
                    >
                      {Number(transaction.amount ?? 0) >= 0 ? '+' : ''}
                      {formatNumber(Number(transaction.amount ?? 0), { decimals: 2 })}
                    </TableCell>
                    <TableCell className="text-right">
                      {formatNumber(transaction.balance_after == null ? null : Number(transaction.balance_after), { decimals: 2 })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination
              page={page}
              total={total}
              onPageChange={setPage}
              label="transactions"
            />
          </div>
        )}
        </CardContent>
      </Card>
    </div>
  );
};

