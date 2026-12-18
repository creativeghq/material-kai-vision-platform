import source from './quickFill.bookmarklet.js?raw';

/** The bookmark carries the filling code itself: many sites refuse a script loaded from elsewhere. */
export const quickFillBookmark = (appOrigin: string): string =>
  `javascript:${encodeURIComponent(source.replace('__APP_ORIGIN__', appOrigin).replace(/\n\s*/g, '\n').trim())}`;
