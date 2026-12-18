import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { Layout } from '@/components/core/Layout';
import QuickFillPage from './QuickFillPage';
import { QuickFillWindow } from './QuickFillWindow';

/** One address: the bookmark's small window, or the page that hands the bookmark out. */
const QuickFillRoute: React.FC = () => {
  const [params] = useSearchParams();
  return params.get('window') === '1' ? <QuickFillWindow /> : <Layout><QuickFillPage /></Layout>;
};

export default QuickFillRoute;
