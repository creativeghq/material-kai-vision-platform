import React from 'react';

/** A CRM record under its tab row: the open section, and what stands about the record beside it. */
export const RecordBody: React.FC<{ aside?: React.ReactNode; children: React.ReactNode }> = ({ aside, children }) => (
  <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:gap-12">
    <div className="w-full min-w-0 space-y-4 lg:flex-[2_1_520px] [&>[role=tabpanel]]:mt-0">{children}</div>
    {aside && <aside className="w-full min-w-0 space-y-3.5 lg:flex-[1_1_320px]">{aside}</aside>}
  </div>
);
