import React from 'react';
import { useParams } from 'react-router-dom';
import { TradeAccountView } from '@/modules/crm/components/TradeAccountView';

/** A trade customer's account opened from their personal link (#441). */
const TradePortalPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  return <TradeAccountView identity={{ token: token ?? '' }} />;
};

export default TradePortalPage;
