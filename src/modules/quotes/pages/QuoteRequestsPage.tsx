import React, { useState, useEffect } from 'react';
import { formatDate as formatDateValue } from '@/utils/datetime';
import { FileText, Loader2, Eye, Plus, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

import { Button } from '@/components/core/ui/button';
import { PageHeader } from '@/components/shared/PageHeader';
import { HubEmptyState } from '@/components/core/hub';
import { QuoteStatusBadge } from '@/lib/quoteStatus';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/core/ui/table';
import { TablePagination, paginate, clampPage } from '@/components/core/ui/table-pagination';
import { useToast } from '@/hooks/use-toast';
import { getErrorMessage } from '@/utils/errorText';
import { quotesService, QuoteWithItems } from '../services/QuotesService';
import { QuoteRequestModal } from '../components/QuoteRequestModal';
import { CreateQuoteModal } from '../components/CreateQuoteModal';

export const QuoteRequestsPage: React.FC = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [quoteRequests, setQuoteRequests] = useState<QuoteWithItems[]>([]);
  const [selectedQuote, setSelectedQuote] = useState<QuoteWithItems | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [page, setPage] = useState(1);

  useEffect(() => {
    loadQuoteRequests();
  }, []);

  // Deleting a request can leave us past the last page.
  useEffect(() => {
    setPage(prev => clampPage(prev, quoteRequests.length));
  }, [quoteRequests.length]);

  const loadQuoteRequests = async () => {
    try {
      setLoading(true);
      const data = await quotesService.getQuoteRequests();
      setQuoteRequests(data);
    } catch (error) {
      console.error('Error loading quote requests:', error);
      toast({
        title: 'Could not load quote requests',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const handleViewQuote = async (quoteId: string) => {
    try {
      const quote = await quotesService.getQuoteRequest(quoteId);
      setSelectedQuote(quote);
      setShowModal(true);
    } catch (error) {
      console.error('Error loading quote details:', error);
      toast({
        title: 'Could not load quote details',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  const handleDeleteQuote = async (quoteId: string) => {
    if (!confirm('Are you sure you want to delete this quote request?')) {
      return;
    }

    try {
      await quotesService.deleteQuoteRequest(quoteId);
      toast({
        title: 'Success',
        description: 'Quote request deleted successfully',
      });
      loadQuoteRequests();
    } catch (error) {
      console.error('Error deleting quote request:', error);
      toast({
        title: 'Could not delete quote request',
        description: getErrorMessage(error),
        variant: 'destructive',
      });
    }
  };

  const formatDate = (dateString: string) => formatDateValue(dateString);


  if (loading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-12 w-12 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <PageHeader
        icon={FileText}
        title="Quote Requests"
        subtitle="Manage your material quote requests"
        actions={<Button onClick={() => setShowCreateModal(true)}><Plus className="h-4 w-4" />New Quote Request</Button>}
      />
      <div className="p-4 sm:p-6">
        {quoteRequests.length === 0 ? (
          <HubEmptyState
            icon={FileText}
            title="No quote requests yet"
            action={<Button onClick={() => setShowCreateModal(true)}><Plus className="h-4 w-4" />Create Your First Quote Request</Button>}
          />
        ) : (
          <div className="dashboard-card overflow-hidden p-0">
            <div className="flex items-center justify-between px-5 py-4 border-b border-border/60">
              <div>
                <h3 className="flex items-center gap-2 text-lg font-medium tracking-tight [&>svg]:text-primary">
                  <FileText className="h-4 w-4" /> All Quote Requests
                </h3>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {quoteRequests.length} total request{quoteRequests.length !== 1 ? 's' : ''}
                </p>
              </div>
            </div>
            <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-border">
                      <TableHead>Name</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>Items</TableHead>
                      <TableHead>Created</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {paginate(quoteRequests, page).map((quote) => (
                      <TableRow key={quote.id} className="border-border">
                        <TableCell className="font-medium text-card-foreground">
                          {quote.name || 'Untitled Quote'}
                          {quote.quote_number && <span className="block text-xs font-normal text-muted-foreground">{quote.quote_number}</span>}
                        </TableCell>
                        <TableCell><QuoteStatusBadge status={quote.status} /></TableCell>
                        <TableCell className="text-card-foreground">
                          {quote.items?.length || 0} items
                        </TableCell>
                        <TableCell className="text-card-foreground">
                          {formatDate(quote.created_at)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex gap-2 justify-end">
                            <Button
                              onClick={() => handleViewQuote(quote.id)}
                              variant="outline"
                              size="sm"
                            >
                              <Eye className="h-4 w-4" />
                              View
                            </Button>
                            <Button
                              onClick={() => handleDeleteQuote(quote.id)}
                              variant="outline"
                              size="sm"
                              className="text-destructive hover:bg-destructive/10"
                            >
                              <Trash2 className="h-4 w-4" />
                              Delete
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
            </div>
            <TablePagination
              page={page}
              total={quoteRequests.length}
              onPageChange={setPage}
              label="requests"
            />
          </div>
        )}
      </div>

      {/* Quote Detail Modal */}
      {showModal && selectedQuote && (
        <QuoteRequestModal
          quote={selectedQuote}
          onClose={() => {
            setShowModal(false);
            setSelectedQuote(null);
          }}
          onUpdate={loadQuoteRequests}
        />
      )}

      {/* Create Quote Modal */}
      {showCreateModal && (
        <CreateQuoteModal
          open={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          onSuccess={(quoteId) => {
            setShowCreateModal(false);
            navigate(`/quotes?quote=${quoteId}`);
          }}
        />
      )}
    </div>
  );
};

