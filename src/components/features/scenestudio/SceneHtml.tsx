import React from 'react';
import { useThree } from '@react-three/fiber/legacy';
import { Html as DreiHtml } from '@react-three/drei/legacy';

/** Use this, never drei's own `Html`: mounted before the canvas connects its events, drei moves the first label to a second root and React 19's late unmount of the first one empties it. */
export const Html: React.FC<React.ComponentProps<typeof DreiHtml>> = (props) => {
  const connected = useThree((s) => s.events.connected);
  return connected ? <DreiHtml {...props} /> : null;
};
