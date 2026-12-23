import { createContext } from 'react';

/** 'click': a plain click opens a front (tours and viewers, where a click selects nothing). 'pin': a click belongs to the host (selection), so the hover pin opens it. */
export type FrontPress = 'click' | 'pin';
export const FrontPressContext = createContext<FrontPress>('pin');
