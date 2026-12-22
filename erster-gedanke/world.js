// Alles Sichtbare: Himmel (das Augenlid), Neuronen, Fäden, Schatten, Teilchen.
import * as THREE from './lib/three.module.min.js';
export const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export const shared = {
  uTime: { value: 0 }, uDay: { value: 0 }, uOpen: { value: 0 }, uPx: { value: 800 },
  cA: { value: new THREE.Color() }, cB: { value: new THREE.Color() }, cC: { value: new THREE.Color() }, cL: { value: new THREE.Color() }
};
const mat = (vs, fs, o = {}) => new THREE.ShaderMaterial({ uniforms: { ...shared, ...(o.uniforms || {}) }, vertexShader: vs, fragmentShader: fs, ...Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'uniforms')) });
const COMMON = 'uniform float uTime,uDay,uOpen;uniform vec3 cA,cB,cC,cL;\n';
const END = '\n#include <colorspace_fragment>\n}';

// ---------- Himmel: Rauschen wird einmal vorberechnet, danach kostet er pro Bild fast nichts ----------
const NOISE = `
float h(vec3 p){p=fract(p*.3183099+.1);p*=17.;return fract(p.x*p.y*p.z*(p.x+p.y+p.z));}
float n(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),
 mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*n(p);p=p*2.03+7.1;a*=.5;}return s;}`;
export function makeSky(renderer) {
  const rt = new THREE.WebGLRenderTarget(2048, 1024, { depthBuffer: false });
  rt.texture.wrapS = THREE.RepeatWrapping;
  const bake = new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: NOISE + `varying vec2 v;void main(){float a=(v.x-.5)*6.2831853,b=(v.y-.5)*3.14159265;
      vec3 d=vec3(sin(a)*cos(b),sin(b),-cos(a)*cos(b));vec3 w=vec3(fbm(d*2.+3.),fbm(d*2.+11.),fbm(d*2.+19.))-.5;
      float cl=fbm(d*2.4+w*1.6);float r=abs(fbm(d*3.2+w*2.6+5.)-.48);float ve=smoothstep(.055,.0,r);
      float r2=abs(fbm(d*7.+w*3.+31.)-.47);float ve2=smoothstep(.04,.0,r2)*smoothstep(.35,.6,cl);
      gl_FragColor=vec4(cl,ve,ve2,1.);}`, depthTest: false
  });
  const q = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), bake), sc = new THREE.Scene(); sc.add(q); q.frustumCulled = false;
  renderer.setRenderTarget(rt); renderer.render(sc, new THREE.Camera()); renderer.setRenderTarget(null); bake.dispose();
  const m = mat('varying vec3 d;void main(){d=position;vec4 p=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_Position=p;}',
    COMMON + `uniform sampler2D tex;varying vec3 d;
    void main(){vec3 D=normalize(d);float az=atan(D.x,-D.z),el=asin(clamp(D.y,-1.,1.));
     vec4 t=texture2D(tex,vec2(az/6.2831853+.5,el/3.14159265+.5));
     float up=smoothstep(-.9,1.1,D.y);
     vec3 c=mix(cA,cB,clamp(t.r*1.5-.35+up*.35,0.,1.));
     float beat=.75+.25*sin(uTime*2.618);
     c+=cC*(t.g*.22*beat+t.b*.10);
     // Das Lid: ein linsenförmiger Spalt, der sich von Gedanke zu Gedanke öffnet
     float X=.72+1.1*uOpen,k=1.-(az/X)*(az/X);float hw=uOpen*max(k,0.);float e=el-.16+.10*(1.-k);
     float gap=abs(e)-hw;float so=.012+.09*uOpen;float lens=smoothstep(so,-so,gap)*smoothstep(0.,.25,k);
     float glow=exp(-max(gap,0.)*(11.-7.*uOpen))*smoothstep(-.5,.7,k);
     c+=cL*glow*(.13+.5*uOpen);
     c=mix(c,mix(cL,vec3(1.,.97,.9),.35)*(.80+.25*t.r),lens*smoothstep(.0,.03,uOpen));
     gl_FragColor=vec4(c,1.);
#include <colorspace_fragment>
 gl_FragColor.rgb+=(fract(sin(dot(gl_FragCoord.xy,vec2(12.98,78.23)))*43758.5)-.5)*.012;}`, { side: THREE.BackSide, depthWrite: false, uniforms: { tex: { value: rt.texture } } });
  const s = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 32), m); s.renderOrder = -10; s.frustumCulled = false; return s;
}

// ---------- Neuron: Zellkörper mit verzweigten Dendriten, prozedural gewachsen ----------
function neuronGeometry(seed, seg, rad, sph) {
  const R = rng(seed), P = [], N = [], T = [], I = [];
  const dirs = []; while (dirs.length < 8) { const d = V(R() * 2 - 1, R() * 2 - 1, R() * 2 - 1); if (d.length() < 0.2) continue; d.normalize(); if (dirs.every(o => o.dot(d) < 0.62)) dirs.push(d); }
  const s = new THREE.SphereGeometry(1, sph, sph * 0.7 | 0), sp = s.attributes.position, v = V();
  for (let i = 0; i < sp.count; i++) {
    v.fromBufferAttribute(sp, i).normalize(); let r = 0.062;
    for (const d of dirs) r += 0.034 * Math.max(0, v.dot(d)) ** 14;
    sp.setXYZ(i, v.x * r, v.y * r, v.z * r);
  }
  s.computeVertexNormals();
  for (let i = 0; i < sp.count; i++) { P.push(sp.getX(i), sp.getY(i), sp.getZ(i)); N.push(s.attributes.normal.getX(i), s.attributes.normal.getY(i), s.attributes.normal.getZ(i)); T.push(0); }
  I.push(...s.index.array);
  const limb = (o, d, L, r0, t0, depth) => {
    const base = P.length / 3, p = o.clone(), dir = d.clone(), bend = V(R() - .5, R() - .5, R() - .5).multiplyScalar(0.55);
    const a = V(), b = V();
    for (let i = 0; i <= seg; i++) {
      const u = i / seg, r = r0 * (1 - u) ** 0.8 + 0.0016;
      a.crossVectors(dir, Math.abs(dir.y) < .9 ? V(0, 1, 0) : V(1, 0, 0)).normalize(); b.crossVectors(dir, a);
      for (let k = 0; k <= rad; k++) {
        const w = k / rad * Math.PI * 2, x = V().addScaledVector(a, Math.cos(w)).addScaledVector(b, Math.sin(w));
        P.push(p.x + x.x * r, p.y + x.y * r, p.z + x.z * r); N.push(x.x, x.y, x.z); T.push(t0 + (1 - t0) * u);
      }
      if (i < seg) for (let k = 0; k < rad; k++) { const q = base + i * (rad + 1) + k; I.push(q, q + 1, q + rad + 1, q + 1, q + rad + 2, q + rad + 1); }
      if (depth && i === (seg * .45 | 0)) for (let j = 0; j < 2; j++) limb(p.clone(), dir.clone().add(V(R() - .5, R() - .5, R() - .5).multiplyScalar(1.7)).normalize(), L * (.35 + R() * .3), r * .7, t0 + (1 - t0) * u, depth - 1);
      dir.addScaledVector(bend, 1 / seg).normalize(); p.addScaledVector(dir, L / seg);
    }
  };
  for (const d of dirs) limb(d.clone().multiplyScalar(0.07), d, 0.13 + R() * 0.13, 0.019, 0.12, 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(T, 1)); g.setIndex(I); return g;
}
const NV = `attribute float aT;attribute vec4 aS;varying vec3 vN,vV;varying float vT;varying vec4 vS;uniform float uTime;
void main(){vT=aT;vS=aS;vec3 p=position;float ph=instanceMatrix[3].x*7.+instanceMatrix[3].z*5.;
 p+=vec3(sin(uTime*.8+ph+p.y*14.),sin(uTime*.7+ph*1.3+p.z*14.),sin(uTime*.9+ph*.7+p.x*14.))*.012*aT*aT;
 p*=1.+aS.y*.16*(1.-aT*.6);
 vec4 m=modelViewMatrix*instanceMatrix*vec4(p,1.);vV=-m.xyz;vN=normalMatrix*mat3(instanceMatrix)*normal;gl_Position=projectionMatrix*m;}`;
// aS: x wach, y Blitz, z Art (0 normal, 1 Erinnerung, 2 Ursprung), w hervorgehoben
export class Neurons {
  constructor(scene, cap = 16) {
    this.meshes = [11, 47, 93].map(s => {
      const g = neuronGeometry(s, 7, 5, 18); g.setAttribute('aS', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
      const m = new THREE.InstancedMesh(g, Neurons.mat ||= mat(NV, COMMON + `varying vec3 vN,vV;varying float vT;varying vec4 vS;
       void main(){vec3 N=normalize(vN),W=normalize(vV);float f=pow(1.-max(dot(N,W),0.),2.2);float l=.55+.45*N.y;
        vec3 sleep=mix(vec3(.105,.022,.040),vec3(.42,.12,.15),f)*(.7+.6*l)+cB*.25;
        vec3 wake=mix(vec3(.80,.36,.27),vec3(1.,.84,.70),f)*(.75+.4*l);
        vec3 gold=vec3(1.,.40,.03);
        vec3 c=mix(sleep,wake,vS.x);
        float mem=step(.5,vS.z)*step(vS.z,1.5);c=mix(c,gold*(.80+.6*f)*(.80+.4*vS.x),mem*(.95-.35*vT));
        float org=step(1.5,vS.z);c=mix(c,vec3(1.,.93,.82)*(.8+.3*f),org*(1.-.55*vT));
        float wave=smoothstep(.35,.0,abs(vT-(1.-vS.y)*1.3));c+=vec3(1.,.72,.45)*wave*vS.y*1.1+vec3(1.,.8,.6)*vS.y*.35*(1.-vT);
        c+=vec3(1.,.75,.5)*vS.w*(.12+.5*f);
        c=mix(c,vec3(.33,.04,.09)*(.6+.9*l)+vec3(1.,.5,.35)*f*.5+vS.y*vec3(.7,.35,.1),uDay);
        gl_FragColor=vec4(c,1.);` + END), cap);
      m.frustumCulled = false; m.count = 0; scene.add(m); return m;
    });
    this.o = new THREE.Object3D(); this.cap = cap;
  }
  update(list) {
    const cnt = [0, 0, 0];
    for (const n of list) {
      const k = n.variant, m = this.meshes[k], i = cnt[k]++; if (i >= this.cap) continue;
      this.o.position.copy(n.pos); this.o.rotation.set(n.rot, n.rot * 2.3, 0); this.o.scale.setScalar(Math.max(n.scale, .0001)); this.o.updateMatrix();
      m.setMatrixAt(i, this.o.matrix); m.geometry.attributes.aS.setXYZW(i, n.lit, n.flash, n.kind, n.hi);
    }
    this.meshes.forEach((m, k) => { m.count = Math.min(cnt[k], this.cap); m.instanceMatrix.needsUpdate = true; m.geometry.attributes.aS.needsUpdate = true; });
  }
}
// Ferner Wald aus riesigen Nervenzellen, gibt Tiefe
export function makeForest(scene) {
  const R = rng(5), g = neuronGeometry(23, 5, 3, 10), c = 70;
  g.setAttribute('aS', new THREE.InstancedBufferAttribute(new Float32Array(c * 4), 4));
  const m = new THREE.InstancedMesh(g, mat(NV, COMMON + `varying vec3 vN,vV;varying float vT;varying vec4 vS;
    void main(){float d=length(vV);float f=pow(1.-max(dot(normalize(vN),normalize(vV)),0.),2.);float fog=smoothstep(6.,34.,d);
     vec3 c=mix(cA*.6+cC*f*.22,mix(cA,cB,.5),fog*.85);
     float p=smoothstep(.97,1.,sin(uTime*.45+vS.x*40.-vT*2.5));c+=cL*p*.22*(1.-fog*.6)*smoothstep(.12,.3,vT);
     gl_FragColor=vec4(c,1.);` + END), c), o = new THREE.Object3D();
  for (let i = 0; i < c; i++) {
    const a = R() * 6.283, r = 13 + R() * 21, y = -9 + R() * 22;
    o.position.set(Math.sin(a) * r, y, -Math.cos(a) * r); o.rotation.set(R() * 6, R() * 6, R() * 6); o.scale.setScalar(9 + R() * 13 * r / 20); o.updateMatrix();
    m.setMatrixAt(i, o.matrix); g.attributes.aS.setX(i, R());
  }
  m.frustumCulled = false; scene.add(m);
}

// ---------- Fäden: ein einziger Zeichenaufruf für alle, die Kurve entsteht im Vertex-Shader ----------
export class Threads {
  constructor(scene, cap = 72) {
    const S = 30, K = 6, g = new THREE.InstancedBufferGeometry(), p = [], ix = [];
    for (let i = 0; i <= S; i++) for (let k = 0; k <= K; k++) p.push(i / S, k / K * Math.PI * 2, 0);
    for (let i = 0; i < S; i++) for (let k = 0; k < K; k++) { const q = i * (K + 1) + k; ix.push(q, q + K + 1, q + 1, q + 1, q + K + 1, q + K + 2); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(ix);
    this.a = {}; for (const [n, s] of [['iA', 3], ['iB', 3], ['iC', 3], ['iP', 4], ['iQ', 4]]) { this.a[n] = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, this.a[n]); }
    this.g = g; this.cap = cap;
    // iP: gewachsen, Impuls(-1 = keiner), Biss 0..1, Strom; iQ: Bissort, Takte, Farbe(0 normal, 1 gezogen, 2 zu weit), Dicke
    const m = new THREE.Mesh(g, mat(`attribute vec3 iA,iB,iC;attribute vec4 iP,iQ;varying vec3 vN,vV;varying float vU;varying vec4 vP,vQ;uniform float uTime;
      void main(){float u=position.x*iP.x;vU=u;vP=iP;vQ=iQ;vec3 c=mix(mix(iA,iB,u),mix(iB,iC,u),u);
       vec3 T=normalize(mix(iB-iA,iC-iB,u)+1e-5);vec3 n1=normalize(cross(T,vec3(.13,1.,.07))),n2=cross(T,n1);
       c+=n1*sin(u*17.+uTime*1.1+iA.x*9.)*.006*sin(u*3.1416);
       float r=.0062+.006*pow(abs(u-.5)*2.,3.);
       float st=iQ.y;float b=fract(u*st);float inner=step(.5/st,u)*step(u,1.-.5/st);r+=.0085*inner*smoothstep(.055*st,.0,min(b,1.-b));
       r+=.013*exp(-pow((u-iP.y)*9.,2.))*step(0.,iP.y);
       r*=1.-.75*iP.z*exp(-pow((u-iQ.x)*8.,2.));r*=iQ.w;
       vec3 N=n1*cos(position.y)+n2*sin(position.y);vec4 v=modelViewMatrix*vec4(c+N*r,1.);vV=-v.xyz;vN=normalMatrix*N;gl_Position=projectionMatrix*v;}`,
      COMMON + `varying vec3 vN,vV;varying float vU;varying vec4 vP,vQ;void main(){
       float f=pow(1.-max(dot(normalize(vN),normalize(vV)),0.),1.6);
       vec3 on=mix(vec3(.62,.17,.12),vec3(1.,.62,.42),f),off=mix(vec3(.13,.03,.05),vec3(.36,.12,.15),f);
       vec3 c=mix(off,on,vP.w);
       c+=vec3(1.,.74,.42)*exp(-pow((vU-vP.y)*6.5,2.))*step(0.,vP.y)*1.3;
       c=mix(c,vec3(.02,.10,.11)+vec3(.1,.5,.5)*f,clamp(vP.z*1.6,0.,1.)*exp(-pow((vU-vQ.x)*(7.-4.*vP.z),2.)));
       c=mix(c,vec3(1.,.86,.62)*(.75+.35*sin(uTime*9.-vU*16.)),step(.5,vQ.z)*step(vQ.z,1.5));
       c=mix(c,vec3(.50,.10,.12),step(1.5,vQ.z));
       c=mix(c,vec3(.40,.05,.11)+f*vec3(.5,.2,.1)+vec3(1.,.5,.2)*exp(-pow((vU-vP.y)*6.5,2.))*step(0.,vP.y),uDay);
       gl_FragColor=vec4(c,1.);` + END));
    m.frustumCulled = false; scene.add(m);
  }
  begin() { this.i = 0; }
  push(A, B, C, grow, pulse, bite, power, biteT, steps, tint, w) {
    const i = this.i; if (i >= this.cap) return; this.i++;
    this.a.iA.setXYZ(i, A.x, A.y, A.z); this.a.iB.setXYZ(i, B.x, B.y, B.z); this.a.iC.setXYZ(i, C.x, C.y, C.z);
    this.a.iP.setXYZW(i, grow, pulse, bite, power); this.a.iQ.setXYZW(i, biteT, steps, tint, w);
  }
  end() { this.g.instanceCount = this.i; for (const k in this.a) this.a[k].needsUpdate = true; }
}

// ---------- Lichthöfe ----------
export class Halos {
  constructor(scene, dark, cap = 200) {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(2, 2); g.index = q.index; g.setAttribute('position', q.attributes.position);
    this.p = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); this.c = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iP', this.p); g.setAttribute('iC', this.c); this.g = g; this.cap = cap;
    const m = new THREE.Mesh(g, mat(`attribute vec4 iP,iC;varying vec2 u;varying vec4 c;void main(){u=position.xy;c=iC;vec4 v=modelViewMatrix*vec4(iP.xyz,1.);v.xy+=u*iP.w;v.z+=.02;gl_Position=projectionMatrix*v;}`,
      // c.a > 1 zeichnet einen Ring statt eines Lichtpunkts
      COMMON + `varying vec2 u;varying vec4 c;void main(){float r=length(u);if(r>1.)discard;float g=pow(1.-r,2.6);
       float ring=smoothstep(.045,.0,abs(r-.82));float isR=step(1.001,c.a);float a=mix(g*c.a,ring*(c.a-1.),isR);
       gl_FragColor=vec4(${dark ? 'c.rgb' : 'c.rgb*a*(1.-.6*uDay)'},${dark ? 'a' : '1.'});` + END, { transparent: true, depthWrite: false, blending: dark ? THREE.NormalBlending : THREE.AdditiveBlending }));
    m.frustumCulled = false; m.renderOrder = dark ? 3 : 4; scene.add(m);
  }
  begin() { this.i = 0; }
  push(p, s, r, g, b, a) { const i = this.i; if (i >= this.cap) return; this.i++; this.p.setXYZW(i, p.x, p.y, p.z, s); this.c.setXYZW(i, r, g, b, a); }
  end() { this.g.instanceCount = this.i; this.p.needsUpdate = this.c.needsUpdate = true; }
}

// ---------- Teilchen und Staub ----------
export class Sparks {
  constructor(scene, cap = 900) {
    const g = new THREE.BufferGeometry(); this.cap = cap; this.i = 0;
    this.p = new THREE.BufferAttribute(new Float32Array(cap * 3), 3); this.v = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
    this.b = new THREE.BufferAttribute(new Float32Array(cap * 2).fill(-99), 2); this.c = new THREE.BufferAttribute(new Float32Array(cap * 3), 3);
    g.setAttribute('position', this.p); g.setAttribute('aV', this.v); g.setAttribute('aB', this.b); g.setAttribute('aC', this.c);
    const m = new THREE.Points(g, mat(`attribute vec3 aV,aC;attribute vec2 aB;varying vec4 c;uniform float uTime,uPx;void main(){float t=uTime-aB.x,k=t/aB.y;
      if(k<0.||k>1.){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
      vec4 v=modelViewMatrix*vec4(position+aV*(1.-exp(-t*2.4))/2.4+vec3(0.,.05*t*t,0.),1.);c=vec4(aC,(1.-k)*(1.-k));gl_Position=projectionMatrix*v;gl_PointSize=uPx*.017*(1.-k*.6)/max(-v.z,.1);}`,
      COMMON + `varying vec4 c;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;gl_FragColor=vec4(c.rgb*c.a*(1.-r)*1.6,1.);` + END, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    m.frustumCulled = false; m.renderOrder = 5; scene.add(m);
  }
  burst(p, n, sp, r, g, b, life = 1.2) {
    for (let k = 0; k < n; k++) {
      const i = this.i = (this.i + 1) % this.cap, z = Math.random() * 2 - 1, a = Math.random() * 6.283, q = Math.sqrt(1 - z * z), s = sp * (.3 + Math.random());
      this.p.setXYZ(i, p.x, p.y, p.z); this.v.setXYZ(i, q * Math.cos(a) * s, z * s, q * Math.sin(a) * s); this.b.setXY(i, shared.uTime.value, life * (.5 + Math.random() * .8)); this.c.setXYZ(i, r, g, b);
    }
    this.p.needsUpdate = this.v.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
}
export function makeDust(scene) {
  const n = 420, p = new Float32Array(n * 3), R = rng(8);
  for (let i = 0; i < n; i++) { const a = R() * 6.283, r = .8 + R() * R() * 9; p.set([Math.sin(a) * r, -1 + R() * 5.5, Math.cos(a) * r], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.Points(g, mat(`varying float a;uniform float uTime,uPx;void main(){vec3 p=position;float s=p.x*3.+p.z;p+=vec3(sin(uTime*.13+s),sin(uTime*.17+s*1.7),cos(uTime*.11+s))*.35;
    vec4 v=modelViewMatrix*vec4(p,1.);a=(.35+.65*sin(uTime*.5+s*5.)*sin(uTime*.5+s*5.))*smoothstep(.3,1.,-v.z);gl_Position=projectionMatrix*v;gl_PointSize=uPx*.0085/max(-v.z,.2);}`,
    COMMON + `varying float a;void main(){float r=length(gl_PointCoord-.5)*2.;if(r>1.)discard;gl_FragColor=vec4((cL*.45+cC*.2)*a*(1.-r),1.);` + END, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  m.frustumCulled = false; m.renderOrder = 2; scene.add(m);
}
// Membran unter den Füssen, damit man in VR sicher steht
export function makeFloor(scene) {
  const m = new THREE.Mesh(new THREE.CircleGeometry(2.6, 64), mat('varying vec2 p;void main(){p=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    COMMON + `varying vec2 p;void main(){float r=length(p),a=atan(p.y,p.x);
      float f=0.;for(int i=0;i<3;i++){float k=float(i);f+=smoothstep(.93,1.,sin(a*(13.+k*8.)+sin(r*(3.+k)+k*2.)*1.6+k));}
      float ring=smoothstep(.02,.0,abs(r-.55));float puls=smoothstep(.25,.0,abs(r-fract(uTime/2.4)*3.));
      float A=smoothstep(2.6,.4,r);gl_FragColor=vec4(mix(cA*.7,cC,f*.5+ring*.5+puls*f*.7)+cL*(puls*f*.35+ring*.12),A*(.5+.4*f+ring*.3));` + END, { transparent: true, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.y = .01; m.renderOrder = 1; scene.add(m);
}
// Das Vergessen: stachelige, kalte Tintenwesen
export class Shades {
  constructor(scene, cap = 10) {
    const g = new THREE.IcosahedronGeometry(1, 5); g.setAttribute('aS', new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage));
    this.m = new THREE.InstancedMesh(g, mat(`attribute vec4 aS;varying vec3 vN,vV;varying float vD;uniform float uTime;void main(){vec3 d=normalize(position);float t=uTime*(1.8+aS.x*3.)+aS.y*20.;
      float s=pow(.5+.5*sin(d.x*7.+t)*sin(d.y*8.-t*.8)*sin(d.z*7.+t*.6)+.25*sin(d.x*15.-d.z*13.+t*1.7),4.);vD=s;
      vec4 v=modelViewMatrix*instanceMatrix*vec4(d*(.62+s*1.15),1.);vV=-v.xyz;vN=normalMatrix*mat3(instanceMatrix)*d;gl_Position=projectionMatrix*v;}`,
      COMMON + `varying vec3 vN,vV;varying float vD;void main(){float f=pow(1.-abs(dot(normalize(vN),normalize(vV))),2.);
      gl_FragColor=vec4(vec3(.004,.022,.028)+vec3(.12,.62,.60)*f*(.55+.5*vD),1.);` + END), cap);
    this.m.frustumCulled = false; this.m.count = 0; scene.add(this.m); this.o = new THREE.Object3D();
  }
  update(l) {
    l.forEach((s, i) => { this.o.position.copy(s.pos); this.o.scale.setScalar(.085 * s.scale); this.o.updateMatrix(); this.m.setMatrixAt(i, this.o.matrix); this.m.geometry.attributes.aS.setXYZW(i, s.gnaw ? 1 : 0, s.seed, 0, 0); });
    this.m.count = l.length; this.m.instanceMatrix.needsUpdate = this.m.geometry.attributes.aS.needsUpdate = true;
  }
}
// Schrift im Raum (nur in VR nötig)
export class Panel {
  constructor(parent, w, h, px) {
    this.cv = document.createElement('canvas'); this.cv.width = px; this.cv.height = px * h / w | 0; this.x = this.cv.getContext('2d');
    this.t = new THREE.CanvasTexture(this.cv); this.t.colorSpace = THREE.SRGBColorSpace; this.t.anisotropy = 4;
    this.m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: this.t, transparent: true, depthWrite: false, depthTest: false })); this.m.renderOrder = 20; parent.add(this.m); this.key = '';
  }
  draw(key, fn) { if (key === this.key) return; this.key = key; this.x.clearRect(0, 0, this.cv.width, this.cv.height); fn(this.x, this.cv.width, this.cv.height); this.t.needsUpdate = true; }
}
