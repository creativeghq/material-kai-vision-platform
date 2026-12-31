import { execSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('floating labels in a 3D scene', () => {
  it("come from SceneHtml, because drei's Html loses the first label on React 19", () => {
    const files = execSync("git grep --untracked -lE \"[{,] *Html\\b[^}]*\\} from '@react-three/drei/legacy'\" -- src", { encoding: 'utf8' }).trim().split('\n');
    expect(files).toEqual(['src/components/features/scenestudio/SceneHtml.tsx']);
  });
});
