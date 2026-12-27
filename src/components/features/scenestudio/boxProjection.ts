/** Parallax-corrected reflections: a glossy surface reflects the room's probe as the room's own box, not as a scene at infinity. */
import { ShaderChunk, Vector3, type Material, type WebGLProgramParametersWithUniforms } from 'three';

export const ROOM_BOX = {
  boxMin: { value: new Vector3() },
  boxMax: { value: new Vector3() },
  probeAt: { value: new Vector3() },
  boxOn: { value: 0 },
};

/** The probe in use and the room it was captured in; null when the reflections come from the default environment. */
export function setRoomBox(room: { outline: Array<[number, number]>; base?: number; height: number } | null, probeAt: Vector3 | null): void {
  if (!room || !probeAt) { ROOM_BOX.boxOn.value = 0; return; }
  const xs = room.outline.map((p) => p[0]); const zs = room.outline.map((p) => p[1]);
  const base = room.base ?? 0;
  ROOM_BOX.boxMin.value.set(Math.min(...xs), base, Math.min(...zs));
  ROOM_BOX.boxMax.value.set(Math.max(...xs), base + room.height, Math.max(...zs));
  ROOM_BOX.probeAt.value.copy(probeAt);
  ROOM_BOX.boxOn.value = 1;
}

const TURN = 'reflectVec = transformDirectionByInverseViewMatrix( reflectVec, viewMatrix );';
const PROJECT = `${TURN}
			if ( boxOn > 0.5 ) {
				vec3 toMax = ( boxMax - vBoxWorld ) / reflectVec;
				vec3 toMin = ( boxMin - vBoxWorld ) / reflectVec;
				vec3 far = max( toMax, toMin );
				float reach = min( min( far.x, far.y ), far.z );
				reflectVec = normalize( vBoxWorld + reflectVec * reach - probeAt );
			}`;

export function patchBoxProjection(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, ROOM_BOX);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vBoxWorld;')
    .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvBoxWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vBoxWorld;\nuniform vec3 boxMin;\nuniform vec3 boxMax;\nuniform vec3 probeAt;\nuniform float boxOn;')
    .replace('#include <envmap_physical_pars_fragment>', ShaderChunk.envmap_physical_pars_fragment.replace(TURN, PROJECT));
}

/** Makes one material's reflections box-projected; the change is in its own program only. */
export function boxProjected<M extends Material>(m: M | null): M | null {
  if (!m) return m;
  m.onBeforeCompile = (shader) => patchBoxProjection(shader);
  m.customProgramCacheKey = () => 'box-projected';
  return m;
}
