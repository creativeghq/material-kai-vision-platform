import React, { useState } from 'react';

const CLAMP_AT = 240;

export const ProjectDescription: React.FC<{ text: string }> = ({ text }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="max-w-3xl text-base leading-relaxed">
      <p className={open ? 'whitespace-pre-wrap' : 'line-clamp-3 whitespace-pre-wrap'}>{text}</p>
      {text.length > CLAMP_AT && (
        <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-sm text-primary hover:underline">
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </div>
  );
};
