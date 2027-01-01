import { tr } from './i18n.ts'
import { useEffect, useRef, type ReactNode } from 'react'

const VERT = 'attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}'
/** A lit sphere drawn in the fragment shader; ORM holds occlusion, roughness and metal. */
const FRAG = `precision highp float;varying vec2 v;uniform sampler2D A,N,O,E;uniform vec2 r;uniform vec3 has;
const float PI=3.14159265;
vec3 sky(vec3 d,float g){float t=d.y*.5+.5;vec3 c=mix(vec3(.10,.10,.11),vec3(.55,.62,.72),smoothstep(.25,.95,t));float s=pow(max(dot(d,normalize(vec3(.5,.7,.6))),0.),mix(90.,3.,g));return c+s*mix(3.,.35,g);}
void main(){vec2 q=v*1.08;float d=dot(q,q);if(d>1.){gl_FragColor=vec4(0.);return;}
vec3 n=vec3(q,sqrt(1.-d));float cy=cos(r.y),sy=sin(r.y),cx=cos(r.x),sx=sin(r.x);
vec3 m=vec3(n.x,cy*n.y-sy*n.z,sy*n.y+cy*n.z);m=vec3(cx*m.x+sx*m.z,m.y,-sx*m.x+cx*m.z);
vec2 uv=vec2(atan(m.x,m.z)/PI,.5-asin(clamp(m.y,-1.,1.))/PI)*vec2(2.,2.);
vec3 T=normalize(vec3(n.z,0.,-n.x)+1e-5),B=cross(n,T);
vec3 a=pow(texture2D(A,uv).rgb,vec3(2.2)),o=has.y>.5?texture2D(O,uv).rgb:vec3(1.,.7,0.),t=has.x>.5?texture2D(N,uv).rgb*2.-1.:vec3(0.,0.,1.);
vec3 h=normalize(T*t.x+B*t.y+n*max(t.z,.05)),V=vec3(0.,0.,1.),L=normalize(vec3(.5,.7,.6)),H=normalize(L+V);
float g=clamp(o.g,.05,1.),nl=max(dot(h,L),0.),nh=max(dot(h,H),0.),nv=max(dot(h,V),.02),k=g*g,k2=k*k,dn=nh*nh*(k2-1.)+1.;
vec3 F0=mix(vec3(.04),a,o.b),F=F0+(1.-F0)*pow(1.-max(dot(H,V),0.),5.);
float D=k2/(PI*dn*dn),G=.25/mix(nl*nv+.05,1.,g*.5);
vec3 c=(a*(1.-o.b)/PI+F*D*G)*nl*3.2+a*(1.-o.b)*mix(vec3(.10),vec3(.34),h.y*.5+.5)*o.r;
c+=sky(reflect(-V,h),g)*(F0+(1.-F0)*pow(1.-nv,5.)*(1.-g))*o.r;
if(has.z>.5)c+=pow(texture2D(E,uv).rgb,vec3(2.2))*2.;
c=pow(c/(c+.75)*1.35,vec3(1./2.2));float e=smoothstep(1.,.975,d);gl_FragColor=vec4(c*e,e);}`

export function Sphere({ maps }: { maps: Record<string, Uint8Array> }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current!, gl = c.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true })
    if (!gl) return
    const sh = (type: number, src: string): WebGLShader => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? ''); return s }
    const p = gl.createProgram()!
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p); gl.useProgram(p)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(p, 'p'), 2, gl.FLOAT, false, 0, 0)
    const u = (n: string): WebGLUniformLocation | null => gl.getUniformLocation(p, n)
    let gone = false, rx = 0.4, ry = 0.25, frame = 0
    const draw = (): void => { frame = 0; if (gone) return; gl.viewport(0, 0, c.width, c.height); gl.uniform2f(u('r'), rx, ry); gl.uniform3f(u('has'), +!!maps['normal'], +!!maps['orm'], +!!maps['emission']); gl.drawArrays(gl.TRIANGLES, 0, 3) }
    const ask = (): void => { frame ||= requestAnimationFrame(draw) }
    const load = async (unit: number, name: string, data?: Uint8Array): Promise<void> => {
      const img = data ? await createImageBitmap(new Blob([data as BlobPart], { type: 'image/png' })) : null
      if (gone) return
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture()); gl.uniform1i(u(name), unit)
      if (!img) { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([200, 200, 200, 255])); return }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img); gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    }
    void Promise.all([load(0, 'A', maps['albedo']), load(1, 'N', maps['normal']), load(2, 'O', maps['orm']), load(3, 'E', maps['emission'])]).then(ask)
    let drag = false
    const down = (e: PointerEvent): void => { drag = true; c.setPointerCapture(e.pointerId) }, up = (): void => { drag = false }, move = (e: PointerEvent): void => { if (drag) { rx -= e.movementX * 0.01; ry = Math.min(1.3, Math.max(-1.3, ry - e.movementY * 0.01)); ask() } }
    c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up); c.addEventListener('pointermove', move)
    return () => { gone = true; cancelAnimationFrame(frame); c.removeEventListener('pointerdown', down); c.removeEventListener('pointerup', up); c.removeEventListener('pointermove', move) }
  }, [maps])
  return <canvas ref={ref} className="sphere" width={640} height={640} role="img" aria-label={tr('Material preview on a sphere. Drag to rotate.')} />
}
