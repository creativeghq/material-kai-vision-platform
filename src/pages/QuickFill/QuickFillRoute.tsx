import React from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { QuickFillWindow } from './QuickFillWindow';

/** The small window the bookmark opens. Setting it up is Profile → Keys → Quick Fill. */
const QuickFillRoute: React.FC = () => {
  const [params] = useSearchParams();
  return params.get('window') === '1' ? <QuickFillWindow /> : <Navigate to="/profile?tab=keys&section=quick-fill" replace />;
};

export default QuickFillRoute;
