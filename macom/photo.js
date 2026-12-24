// Labo photo de Ma Com' : développement d'une photo dans l'appareil (WebGL 2), rien n'est envoyé.
// Chaîne : cadrage → nettoyage du grain → développement (lumière, couleurs) → flou d'arrière-plan ou nouveau décor → lumière, vignette, grain.
// L'appli travaille la lumière, les couleurs et le décor ; elle n'ajoute ni n'enlève jamais un élément du plat.
const VERT = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = p*.5+.5; gl_Position = vec4(p,0.,1.); }`;
const TETE = `#version 300 es
precision highp float; in vec2 uv; out vec4 o; uniform vec2 px;
float lum(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
vec3 lin(vec3 c){ return mix(c/12.92, pow((max(c,0.)+.055)/1.055, vec3(2.4)), step(.04045, c)); }
vec3 gam(vec3 c){ c=max(c,0.); return mix(c*12.92, 1.055*pow(c, vec3(1./2.4))-.055, step(.0031308, c)); }
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float bruit(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
`;
const FRAGS = {
  // cadrage : sortie → photo d'origine. alpha = détourage
  cadre: `uniform sampler2D src, msk; uniform vec2 centre, taille; uniform float ang, aS, miroir; uniform bool aMsk;
    void main(){ vec2 q=(uv-.5)*taille; q.x*=miroir; q.x*=aS; float c=cos(ang), s=sin(ang); q=vec2(c*q.x-s*q.y, s*q.x+c*q.y); q.x/=aS; vec2 t=centre+q; o=vec4(texture(src,t).rgb, aMsk?texture(msk,t).r:1.); }`,
  // nettoyage du grain, bords gardés
  propre: `uniform sampler2D a; uniform float f; void main(){ vec4 c=texture(a,uv); vec3 s=vec3(0.); float w=0.; float sg=.02+.09*f;
    for(int y=-3;y<=3;y++) for(int x=-3;x<=3;x++){ vec3 t=texture(a,uv+vec2(x,y)*px*1.3).rgb; vec3 d=t-c.rgb; float k=exp(-float(x*x+y*y)/9.-dot(d,d)/(2.*sg*sg)); s+=t*k; w+=k; } o=vec4(mix(c.rgb,s/w,min(1.,f*1.6)),c.a); }`,
  gauss: `uniform sampler2D a; uniform vec2 d; void main(){ vec4 s=texture(a,uv)*.227; s+=(texture(a,uv+d*1.385)+texture(a,uv-d*1.385))*.316; s+=(texture(a,uv+d*3.231)+texture(a,uv-d*3.231))*.0703; o=s; }`,
  // développement
  dev: `uniform sampler2D a, moy, large; uniform vec3 gains; uniform float ev,contraste,hl,sh,blancs,noirs,clarte,texture_,vib,sat,gourmand,vert,fade,nb,tons; uniform vec3 tOmbre,tLum;
    vec3 expo(vec3 c){ vec3 l=lin(c)*gains*exp2(ev); float m=max(l.r,max(l.g,l.b)); float k=m>.5? (.5+(1.-exp(-(m-.5)/.5))*.5)/m : 1.; return gam(l*k); }
    void main(){ vec4 A=texture(a,uv); vec3 c=expo(A.rgb); float b=lum(expo(texture(large,uv).rgb)), y=lum(c);
      float wS=1.-smoothstep(.0,.62,b), wH=smoothstep(.42,.98,b);
      c*=1.+sh*1.15*wS*(1.-smoothstep(.5,1.,y)); c*=1.-hl*.42*wH*smoothstep(.3,1.,y);
      float m=lum(expo(texture(moy,uv).rgb)); y=lum(c); float dl=lum(expo(A.rgb))-m; c+=clarte*.95*dl/(1.+abs(dl)*7.)*(1.-pow(abs(2.*y-1.),2.5));
      vec3 fin=(texture(a,uv+vec2(px.x,0)).rgb+texture(a,uv-vec2(px.x,0)).rgb+texture(a,uv+vec2(0,px.y)).rgb+texture(a,uv-vec2(0,px.y)).rgb)*.25; c+=texture_*1.6*(lum(A.rgb)-lum(fin));
      c=(c-noirs*.16)/(1.-noirs*.16-blancs*.16); c=clamp(c,0.,1.); vec3 s=mix(c*c*(3.-2.*c),1.-pow(1.-c,vec3(1.25)),.25*step(1.,0.)); c=contraste>0.?mix(c,s,contraste):mix(c,vec3(.5)+(c-.5)*.55,-contraste);
      y=lum(c); float mx=max(c.r,max(c.g,c.b)), mn=min(c.r,min(c.g,c.b)), S=mx>0.?(mx-mn)/mx:0.; vec3 k=c-y; float peau=smoothstep(.0,.25,c.r-c.g)*smoothstep(-.05,.12,c.g-c.b);
      float chaud=smoothstep(.02,.22,c.r-c.b)*smoothstep(-.04,.1,c.r-c.g), v=smoothstep(.0,.14,c.g-c.r)*smoothstep(.02,.18,c.g-c.b), froid=smoothstep(.02,.2,c.b-c.r);
      float g=1.+sat+vib*(1.-S)*(1.-.5*peau)*1.1+gourmand*(.22*chaud-.45*froid)+vert*.6*v; g*=1.-.8*froid*(1.-smoothstep(.08,.42,y)); g*=1.-.35*smoothstep(.72,1.,S)*smoothstep(1.,1.5,g); c=y+k*max(g,0.); c+=gourmand*chaud*vec3(.022,.004,-.012);
      c=mix(c,vec3(dot(clamp(c,0.,1.),vec3(.34,.5,.16))),nb); y=lum(clamp(c,0.,1.)); c+=tons*(tOmbre*(1.-smoothstep(0.,.6,y))+tLum*smoothstep(.35,1.,y)); c=mix(c,vec3(.085)+c*.86,fade);
      o=vec4(clamp(c,0.,1.),A.a); }`,
  // netteté : masque du sujet (détourage, ellipse, bande)
  zone: `uniform sampler2D a; uniform int mode; uniform vec3 foc; uniform float asp; void main(){ vec4 c=texture(a,uv); float m=c.a; vec2 d=(uv-foc.xy)*vec2(asp,1.);
    if(mode==2) m=1.-smoothstep(foc.z*.8,foc.z*1.75,length(d*vec2(.9,1.12))); if(mode==3) m=1.-smoothstep(foc.z*.55,foc.z*1.7,abs(d.y)); if(mode==1) m=smoothstep(.12,.8,m); o=vec4(c.rgb,m); }`,
  // flou d'objectif : seul l'arrière-plan entre dans le calcul, les points lumineux s'ouvrent en ronds
  bokeh: `uniform sampler2D a; uniform float r; uniform float asp; void main(){ vec3 s=vec3(0.); float w=0.; float t0=hash(uv*917.)*.6; for(int i=0;i<72;i++){ float k=sqrt((float(i)+.5)/72.), t=float(i)*2.39996+t0; vec2 q=uv+vec2(cos(t)/asp,sin(t))*k*r; vec4 c=texture(a,q);
      float l=lum(c.rgb), p=(1.-c.a+.0015)*(1.+7.*pow(l,6.)); s+=c.rgb*p; w+=p; } o=vec4(s/w,1.); }`,
  decor: `uniform sampler2D a, flou, fond, ombre, contact; uniform bool aFond; uniform float fOmbre; uniform float force; void main(){ vec4 c=texture(a,uv);
      if(aFond){ vec3 f=texture(fond,vec2(uv.x,uv.y)).rgb; float s=texture(ombre,uv+vec2(.012,.055)).a*.55+texture(contact,uv+vec2(.003,.014)).a*.62; f*=1.-clamp(s,0.,1.)*fOmbre; float m=smoothstep(.3,.78,c.a); o=vec4(mix(f,c.rgb,m),1.); }
      else o=vec4(mix(texture(flou,uv).rgb,c.rgb,mix(1.,c.a,force)),1.); }`,
  clair: `uniform sampler2D a; void main(){ vec3 c=texture(a,uv).rgb; o=vec4(c*smoothstep(.55,1.,lum(c)),1.); }`,
  fin: `uniform sampler2D a, halo, suj; uniform bool aSuj; uniform float vignette,grain,fHalo,nettete,fLum,asp,graine; uniform int lumiere; uniform vec2 foc;
    float feuille(vec2 p, vec2 c, float an, float L){ p-=c; float s=sin(an),k=cos(an); p=vec2(k*p.x+s*p.y,-s*p.x+k*p.y)/L; float w=.23*(1.-p.x*p.x)*(1.+.35*p.x); return (1.-smoothstep(-.09,.08,abs(p.y)-max(w,0.)))*(1.-smoothstep(.82,1.02,abs(p.x))); }
    void main(){ vec3 c=texture(a,uv).rgb; vec3 v=(texture(a,uv+vec2(px.x,0)).rgb+texture(a,uv-vec2(px.x,0)).rgb+texture(a,uv+vec2(0,px.y)).rgb+texture(a,uv-vec2(0,px.y)).rgb)*.25; c+=(c-v)*nettete*1.5;
      vec3 h=texture(halo,uv).rgb; c=1.-(1.-c)*(1.-h*fHalo*.75); vec2 q=vec2(uv.x*asp,uv.y); float avant=aSuj?smoothstep(.25,.75,texture(suj,uv).a):0.;
      if(lumiere==1){ vec2 r=vec2(q.x*.82+q.y*.57, -q.x*.57+q.y*.82); float w=.13; vec2 g=vec2(fract(r.x*1.55+.05), fract(r.y*1.15+.42)); float pan=smoothstep(.0,w,g.x-.03)*smoothstep(.0,w,.97-g.x)*smoothstep(.0,w,g.y-.02)*smoothstep(.0,w,.98-g.y); pan*=smoothstep(1.35,.55,abs(r.y-.2)+.15); c=mix(c*mix(vec3(1.),vec3(.55,.56,.62),fLum),c*mix(vec3(1.),vec3(1.1,1.05,.95),fLum)+vec3(.03,.02,.0)*fLum,pan); }
      if(lumiere==2){ float s=0.; for(int i=0;i<13;i++){ float f=float(i); vec2 ce=vec2(asp*(1.02-.11*f+.05*sin(f*2.3)),.98-.062*f+.09*cos(f*1.7)); s=max(s,feuille(q,ce,2.2+.55*sin(f*1.9)+(mod(f,2.)<1.?.6:-.6),.17+.035*sin(f*3.1))); } c=mix(c*mix(vec3(1.),vec3(1.1,1.05,.96),fLum),c*vec3(.55,.58,.62),s*fLum*.85*(1.-.55*avant)); }
      if(lumiere==3){ float s=pow(max(0.,1.-length(vec2(uv.x-1.02,(uv.y-1.02)*.9))/1.25),1.8); c=1.-(1.-c)*(1.-vec3(1.,.66,.3)*s*.85*fLum); }
      if(lumiere==4){ float s=pow(max(0.,1.-abs(uv.x+uv.y*.45-1.12)*1.9),2.2); c=1.-(1.-c)*(1.-vec3(1.,.42,.16)*s*.75*fLum); }
      if(lumiere==5){ vec3 s=vec3(0.); for(int i=0;i<15;i++){ float f=float(i)+3.; vec2 ce=vec2(hash(vec2(f,1.7))*asp,.5+.55*hash(vec2(2.9,f))); float R=.025+.05*hash(vec2(f,f*.3)); float d=length(q-ce); s+=mix(vec3(1.,.72,.38),vec3(1.,.9,.7),hash(vec2(f,9.)))*(smoothstep(R,R*.86,d)*.36+smoothstep(R*1.02,R*.93,d)*smoothstep(R*.8,R*.95,d)*.3)*(.35+.65*hash(vec2(f,5.))); } c=1.-(1.-c)*(1.-s*fLum*.8*(1.-avant)); }
      if(lumiere==6){ float d=length((uv-foc)*vec2(asp,1.)); c*=mix(1.,mix(1.28,.34,smoothstep(.12,.85,d)),fLum); }
      float d=length((uv-.5)*vec2(mix(1.,asp,.5),1.))*1.35; c*=1.-vignette*.85*smoothstep(.35,1.15,d); float y=lum(c); float n=(bruit(q*780.+graine)+bruit(q*1500.+graine*2.))*.5-.5; c+=n*grain*.34*(1.-.55*y); o=vec4(clamp(c,0.,1.),1.); }`,
};

export const NEUTRE = { ev: 0, temp: 0, teinte: 0, contraste: 0, hl: 0, sh: 0, blancs: 0, noirs: 0, clarte: 0, texture: 0, vib: 0, sat: 0, gourmand: 0, vert: 0, fade: 0, nb: 0, tons: 0, vignette: 0, grain: 0, halo: 0, nettete: 0, bruit: 0 };
export class Labo {
  constructor(toile) {
    this.toile = toile || document.createElement('canvas');
    const g = this.g = this.toile.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, powerPreference: 'high-performance' });
    if (!g) throw new Error('webgl2');
    this.demi = !!g.getExtension('EXT_color_buffer_float') || !!g.getExtension('EXT_color_buffer_half_float'); g.getExtension('OES_texture_float_linear');
    const sh = (t, s) => { const x = g.createShader(t); g.shaderSource(x, s); g.compileShader(x); if (!g.getShaderParameter(x, g.COMPILE_STATUS)) throw new Error('Effet : ' + g.getShaderInfoLog(x)); return x; };
    const v = sh(g.VERTEX_SHADER, VERT); this.P = {};
    for (const [k, s] of Object.entries(FRAGS)) { const p = g.createProgram(); g.attachShader(p, v); g.attachShader(p, sh(g.FRAGMENT_SHADER, TETE + s)); g.bindAttribLocation(p, 0, 'p'); g.linkProgram(p); if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error('Effet : ' + g.getProgramInfoLog(p));
      const u = {}, n = g.getProgramParameter(p, g.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = g.getActiveUniform(p, i); u[a.name] = [g.getUniformLocation(p, a.name), a.type]; } this.P[k] = { p, u }; }
    const b = g.createBuffer(); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW); g.enableVertexAttribArray(0); g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);
    this.fbo = {}; this.max = g.getParameter(g.MAX_TEXTURE_SIZE);
  }
  tex(source, ancienne) {
    const g = this.g, t = ancienne || g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true); g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, g.RGBA, g.UNSIGNED_BYTE, source); g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, false);
    for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.MIRRORED_REPEAT], [g.TEXTURE_WRAP_T, g.MIRRORED_REPEAT]]) g.texParameteri(g.TEXTURE_2D, k, v); return t;
  }
  photo(c) { this.source = c; this.tSrc = this.tex(c, this.tSrc); this.aS = c.width / c.height; }
  masque(c) { this.tMsk = c ? this.tex(c, this.tMsk) : null; }
  fond(c) { if (c === this.cFond) return; this.cFond = c; if (c) this.tFond = this.tex(c, this.tFond); }
  zone(nom, w, h) {
    const g = this.g; let z = this.fbo[nom]; if (z && z.w === w && z.h === h) return z; if (z) { g.deleteTexture(z.t); g.deleteFramebuffer(z.f); }
    const t = g.createTexture(); g.bindTexture(g.TEXTURE_2D, t); if (this.demi) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA16F, w, h, 0, g.RGBA, g.HALF_FLOAT, null); else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA8, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
    for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
    const f = g.createFramebuffer(); g.bindFramebuffer(g.FRAMEBUFFER, f); g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, t, 0); return (this.fbo[nom] = { t, f, w, h });
  }
  passe(prog, vals, cible, W, H) {
    const g = this.g, { p, u } = this.P[prog]; g.bindFramebuffer(g.FRAMEBUFFER, cible ? cible.f : null); g.viewport(0, 0, W, H); g.useProgram(p); let n = 0; const e = Math.max(1, Math.max(W, H) / 1200); vals = { px: [e / W, e / H], ...vals };
    for (const [k, [l, t]] of Object.entries(u)) { const v = vals[k]; if (t === g.SAMPLER_2D) { g.activeTexture(g.TEXTURE0 + n); g.bindTexture(g.TEXTURE_2D, v || this.vide()); g.uniform1i(l, n++); } else if (t === g.FLOAT) g.uniform1f(l, v || 0); else if (t === g.INT || t === g.BOOL) g.uniform1i(l, Number(v) || 0); else if (t === g.FLOAT_VEC2) g.uniform2fv(l, v || [0, 0]); else if (t === g.FLOAT_VEC3) g.uniform3fv(l, v || [0, 0, 0]); }
    g.drawArrays(g.TRIANGLES, 0, 3); return cible;
  }
  vide() { if (!this.tVide) { const c = document.createElement('canvas'); c.width = c.height = 1; this.tVide = this.tex(c); } return this.tVide; }
  flouter(nom, t, w, h, r) { let a = this.passe('gauss', { a: t, d: [r / w, 0] }, this.zone(nom + '1', w, h), w, h); a = this.passe('gauss', { a: a.t, d: [0, r / h] }, this.zone(nom + '2', w, h), w, h); a = this.passe('gauss', { a: a.t, d: [r * 1.8 / w, 0] }, this.zone(nom + '1', w, h), w, h); return this.passe('gauss', { a: a.t, d: [0, r * 1.8 / h] }, this.zone(nom + '2', w, h), w, h); }
  // R : réglages additionnés ; C : cadrage { cx, cy, l, h, ang (radians), miroir } en parts de la photo ; D : décor
  rendre(R, C, D, W, H) {
    const g = this.g; if (this.toile.width !== W || this.toile.height !== H) { this.toile.width = W; this.toile.height = H; }
    const asp = W / H, gd = Math.max(W, H), q = (n) => { const k = n === 2 ? .5 : Math.min(1, 1100 / gd) / n; return [Math.max(2, Math.round(W * k)), Math.max(2, Math.round(H * k))]; }, aMsk = !!this.tMsk;
    let a = this.passe('cadre', { src: this.tSrc, msk: this.tMsk, aMsk, centre: [C.cx, 1 - C.cy], taille: [C.l, C.h], ang: C.ang || 0, aS: this.aS, miroir: C.miroir ? -1 : 1 }, this.zone('a', W, H), W, H);
    if (R.bruit > .03) a = this.passe('propre', { a: a.t, f: R.bruit }, this.zone('b', W, H), W, H);
    const [w4, h4] = q(4), [w16, h16] = q(12), moy = this.flouter('m', a.t, w4, h4, 1.6), lg = this.flouter('l', moy.t, w16, h16, 1.7);
    const T = R.temp || 0, Tt = R.teinte || 0, B = R.gains || [1, 1, 1], gains = [B[0] * 2 ** (T * .55), B[1] * 2 ** (-Tt * .35), B[2] * 2 ** (-T * .75)], n = lum3(gains); gains.forEach((x, i) => { gains[i] = x / n; });
    let d = this.passe('dev', { ...R, texture_: R.texture, a: a.t, moy: moy.t, large: lg.t, gains, tOmbre: R.tOmbre || [0, 0, 0], tLum: R.tLum || [0, 0, 0] }, this.zone('d', W, H), W, H); const suj = d.t;
    const mode = D.flou > 0 || D.fond ? (D.mode === 'ellipse' ? 2 : D.mode === 'bande' ? 3 : aMsk ? 1 : 0) : 0, foc = [D.fx ?? .5, 1 - (D.fy ?? .5), D.fr ?? .28];
    if (D.fond && aMsk && this.tFond) { const o = this.flouter('o', d.t, w16, h16, 1), k = this.flouter('k', d.t, w4, h4, 1.2); d = this.passe('decor', { a: d.t, fond: this.tFond, ombre: o.t, contact: k.t, aFond: true, fOmbre: D.ombre ?? .6 }, this.zone('e', W, H), W, H); }
    else if (mode) { const z = this.passe('zone', { a: d.t, mode, foc, asp }, this.zone('z', W, H), W, H), [w2, h2] = q(2), r = D.flou * .042, f = this.passe('bokeh', { a: z.t, r, asp }, this.zone('f', w2, h2), w2, h2), f2 = this.passe('gauss', { a: f.t, d: [.55 / w2, .55 / h2] }, this.zone('g', w2, h2), w2, h2); d = this.passe('decor', { a: z.t, flou: f2.t, force: Math.min(1, D.flou * 5) }, this.zone('e', W, H), W, H); }
    let halo = null; if (R.halo > .01) { const c = this.passe('clair', { a: d.t }, this.zone('c', w4, h4), w4, h4); halo = this.flouter('h', c.t, w16 * 2, h16 * 2, 2.2).t; }
    this.passe('fin', { a: d.t, halo, suj, aSuj: aMsk, vignette: R.vignette, grain: R.grain, fHalo: R.halo, nettete: R.nettete, lumiere: D.lumiere || 0, fLum: D.fLum ?? .7, asp, graine: 7.3, foc: foc.slice(0, 2) }, null, W, H); g.flush();
  }
  libere() { this.g.getExtension('WEBGL_lose_context')?.loseContext(); }
}
const lum3 = c => c[0] * .2126 + c[1] * .7152 + c[2] * .0722;
const LIN = Float32Array.from({ length: 256 }, (_, i) => { const c = i / 255; return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4; }), vGam = l => l <= .0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - .055, vLin = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;

// Analyse de la photo : corrige ce qui trahit l'amateur (trop sombre, jaune des ampoules, voile, grain)
export function analyser(source) {
  const k = Math.min(1, 260 / Math.max(source.width, source.height)), c = document.createElement('canvas'); c.width = Math.max(8, Math.round(source.width * k)); c.height = Math.max(8, Math.round(source.height * k));
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(source, 0, 0, c.width, c.height); const { data: p } = x.getImageData(0, 0, c.width, c.height), n = p.length / 4;
  // Balance des blancs : moyenne des zones claires et peu colorées, sinon moyenne pondérée
  const e = [0, 0, 0], N = [0, 0, 0]; let nn = 0;
  for (let i = 0; i < p.length; i += 4) { const r = LIN[p[i]], g = LIN[p[i + 1]], b = LIN[p[i + 2]], mx = Math.max(p[i], p[i + 1], p[i + 2]); if (mx > 250) continue; e[0] += r ** 5; e[1] += g ** 5; e[2] += b ** 5; }
  const s = e.map(v => (v / n) ** .2), ms = (s[0] + s[1] + s[2]) / 3, g0 = s.map(v => ms / Math.max(v, 1e-4));
  for (let i = 0; i < p.length; i += 4) { const r = LIN[p[i]] * g0[0], g = LIN[p[i + 1]] * g0[1], b = LIN[p[i + 2]] * g0[2], mx = Math.max(r, g, b), mn = Math.min(r, g, b); if (mx > .02 && (mx - mn) / mx < .22) { N[0] += LIN[p[i]]; N[1] += LIN[p[i + 1]]; N[2] += LIN[p[i + 2]]; nn++; } }
  const sur = Math.min(1, nn / n / .12), ref = N.map((v, i) => nn ? (v / nn) * sur + s[i] * (1 - sur) : s[i]), mr = lum3(ref), fw = .55 + .33 * sur;
  const gains = ref.map(v => Math.min(2.6, Math.max(.45, (mr / Math.max(v, 1e-4)) ** fw))); gains[0] *= 1.025; gains[2] *= .96;
  const L = new Float32Array(n); for (let i = 0; i < n; i++) L[i] = LIN[p[i * 4]] * gains[0] * .2126 + LIN[p[i * 4 + 1]] * gains[1] * .7152 + LIN[p[i * 4 + 2]] * gains[2] * .0722;
  const T = Float32Array.from(L).sort(), q = f => T[Math.min(n - 1, Math.floor(f * n))], p02 = q(.02), p50 = q(.5), p90 = q(.9), p98 = q(.985);
  const gm = vLin(.47) / Math.max(p50, 1e-4), gh = vLin(.88) / Math.max(p98, 1e-4), lm = Math.log2(gm), lh = Math.log2(gh), ev = Math.max(-1.1, Math.min(2.5, lh + .32, lm > lh ? lh + Math.min(.32, (lm - lh) * .22) : lm * .55 + lh * .45)), m = 2 ** ev, bas = vGam(p02 * m), mi = vGam(p50 * m), ht = vGam(p98 * m), hi = vGam(p90 * m);
  let br = 0, nb = 0; const w = c.width; for (let y = 1; y < c.height - 1; y += 2) for (let X = 1; X < w - 1; X += 2) { const i = y * w + X, d = Math.abs(4 * L[i] - L[i - 1] - L[i + 1] - L[i - w] - L[i + w]) / Math.max(.02, L[i]); if (d < .5) { br += d; nb++; } }
  return { gains, ev, sh: Math.max(0, Math.min(.55, (.42 - mi) * 1.5)), hl: Math.max(0, Math.min(.7, (ht - .93) * 4 + (hi - .86) * 1.5)), noirs: Math.max(0, Math.min(.6, (bas - .035) * 4)), blancs: Math.max(0, Math.min(.5, (.92 - ht) * 2)), contraste: .16, clarte: .26, texture: .22, vib: .13, nettete: .25, bruit: Math.max(0, Math.min(.6, (br / Math.max(1, nb) - .05) * 2.2 + Math.max(0, ev - .8) * .16)) };
}

// ------------------------------------------------------------------ Styles (s'ajoutent à la correction automatique)
export const STYLES = {
  naturel: ['Naturel pro', {}], gourmand: ['Gourmand', { gourmand: .75, contraste: .14, clarte: .12, vib: .12, temp: .06, vert: .25 }], lumineux: ['Lumineux', { ev: .34, sh: .24, contraste: -.05, vib: .12, blancs: .2, temp: -.03, halo: .1, vert: .3 }],
  magazine: ['Magazine', { contraste: .3, clarte: .24, texture: .2, sat: -.06, gourmand: .35, vignette: .2, nettete: .2, tons: .5, tOmbre: [-.01, .004, .02], tLum: [.02, .01, -.01] }], sombre: ['Sombre et chic', { ev: -.62, contraste: .34, clarte: .34, texture: .2, sat: -.08, gourmand: .5, vignette: .58, noirs: .12, sh: -.1 }],
  bistrot: ['Bistrot', { temp: .2, contraste: .16, gourmand: .4, vignette: .24, fade: .14, tons: .6, tOmbre: [.018, .006, -.012], tLum: [.025, .012, -.02] }], chandelle: ['Chandelle', { temp: .36, ev: -.26, contraste: .2, halo: .38, vignette: .46, gourmand: .4, fade: .08 }], marche: ['Marché', { vib: .4, vert: .9, clarte: .16, ev: .1, temp: -.05, contraste: .1 }],
  ete: ['Terrasse d\'été', { ev: .2, temp: .13, vib: .3, halo: .2, sh: .14, vert: .4, tons: .5, tOmbre: [-.01, .012, .025], tLum: [.03, .018, -.01] }], cafe: ['Café', { temp: .12, sat: -.14, fade: .26, contraste: .06, tons: .7, tOmbre: [.022, .01, -.004], tLum: [.022, .014, -.004], grain: .1 }],
  pastel: ['Pastel', { ev: .3, contraste: -.2, sat: -.2, fade: .34, halo: .14, sh: .2, tons: .6, tOmbre: [.02, .004, .02], tLum: [.012, .004, .004] }], pellicule: ['Pellicule', { fade: .32, grain: .3, contraste: .1, sat: -.08, temp: .07, tons: .8, tOmbre: [-.006, .014, .012], tLum: [.028, .012, -.022], halo: .1 }],
  vintage: ['Années 70', { temp: .26, fade: .45, sat: -.12, grain: .34, vignette: .3, tons: 1, tOmbre: [.03, .005, -.004], tLum: [.03, .02, -.035] }], cinema: ['Cinéma', { contraste: .26, sat: -.04, vignette: .26, tons: 1, tOmbre: [-.035, .006, .04], tLum: [.045, .012, -.032], clarte: .1 }], neon: ['Nuit néon', { ev: -.2, contraste: .3, vib: .4, halo: .45, vignette: .4, tons: 1, tOmbre: [.03, -.012, .055], tLum: [.02, -.004, .02] }],
  nb: ['Noir et blanc', { nb: 1, contraste: .26, clarte: .22, texture: .15, grain: .12 }], nbdoux: ['N&B argentique', { nb: 1, contraste: .06, fade: .28, grain: .4, vignette: .2, tons: .6, tOmbre: [.012, .006, -.002], tLum: [.014, .008, -.004] }],
};
export function cumuler(auto, style, force, main) {
  const R = { ...NEUTRE, ...auto }, S = (STYLES[style] || STYLES.naturel)[1];
  for (const [k, v] of Object.entries(S)) R[k] = Array.isArray(v) ? v : (R[k] || 0) + v * force;
  for (const [k, v] of Object.entries(main || {})) R[k] = (R[k] || 0) + v;
  for (const k of ['hl', 'vignette', 'grain', 'halo', 'nettete', 'bruit', 'fade']) R[k] = Math.max(0, R[k]); R.nb = Math.min(1, Math.max(0, R.nb)); R.noirs = Math.min(1.6, R.noirs); R.blancs = Math.min(1.6, R.blancs); return R;
}

// ------------------------------------------------------------------ Décors dessinés par le calcul (libres de droits)
export const DECORS = { studio: 'Studio clair', studiosombre: 'Studio sombre', marbre: 'Marbre blanc', marbrenoir: 'Marbre noir', bois: 'Bois clair', boisfonce: 'Bois foncé', ardoise: 'Ardoise', beton: 'Béton', lin: 'Lin', creme: 'Crème', vert: 'Vert bouteille', terracotta: 'Terracotta', bleu: 'Bleu nuit', rose: 'Rose poudré' };
const UNIS = { creme: [240, 230, 212], vert: [38, 56, 46], terracotta: [178, 92, 62], bleu: [28, 42, 68], rose: [232, 196, 190] };
const _d = new Map();
export function decor(nom, w, h) {
  const cle = `${nom}-${w}x${h}`; if (_d.has(cle)) return _d.get(cle);
  const c = document.createElement('canvas'), W = Math.min(1100, w), H = Math.round(h * W / w); c.width = W; c.height = H; const x = c.getContext('2d'), im = x.createImageData(W, H), p = im.data;
  const R = (a, b) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); }, G = new Float32Array(65536); for (let i = 0; i < 65536; i++) G[i] = R(i & 255, i >> 8);
  const N = (u, v) => { const a = Math.floor(u), b = Math.floor(v); let f = u - a, g = v - b; f = f * f * (3 - 2 * f); g = g * g * (3 - 2 * g); const t = (i, j) => G[((j & 255) << 8) | (i & 255)]; return (t(a, b) * (1 - f) + t(a + 1, b) * f) * (1 - g) + (t(a, b + 1) * (1 - f) + t(a + 1, b + 1) * f) * g; };
  const F = (u, v, o = 5) => { let s = 0, a = .5; for (let i = 0; i < o; i++) { s += a * N(u, v); u = u * 2.03 + 17.1; v = v * 2.03 + 9.7; a *= .5; } return s; };
  for (let j = 0, k = 0; j < H; j++) for (let i = 0; i < W; i++, k += 4) {
    const u = i / W * (W / H), v = j / H; let r, g, b;
    if (nom === 'studio' || nom === 'studiosombre') { const l = nom === 'studio' ? 238 : 56, z = Math.max(0, Math.min(1, (v - .3) / .34)), t = .93 + .07 * z * z * (3 - 2 * z) - .1 * Math.max(0, v - .7), d = Math.hypot(i / W - .5, (v - .5) * .8), e = l * t * (1.06 - (nom === 'studio' ? .22 : .85) * d * d * 1.6) + (N(i * .9, j * .9) - .5) * 2.5; r = e; g = e * .992; b = e * .975; }
    else if (nom.startsWith('marbre')) {   // veines : bruit étiré en biais, quelques grandes, beaucoup de fines
      const a = u * .8 + v * .6, bb = -u * .6 + v * .8, w1 = F(a * 1.1 + 3, bb * 1.6) - .48, w2 = F(a * 2.6 + 21, bb * 3.4) - .48, n1 = F(a * .9 + 40, bb * 1.2), veine = (x0, l) => Math.exp(-Math.abs(x0) / l);
      const V = veine(((bb * 2.1 + w1 * 2.3 + w2 * .5) % 1 + 1.5) % 1 - .5, .018 + .05 * n1) * (.25 + .9 * n1) + veine(((bb * 4.7 + a * .6 + w1 * 3 + w2 * 1.2) % 1 + 1.5) % 1 - .5, .012) * .32, nu = F(a * 1.6 + 8, bb * 2.6 + 5) - .48, gr = N(i * .7, j * .7) - .5;
      if (nom === 'marbre') { const e = 240 + nu * 26 - V * 78 + gr * 3; r = e; g = e * .996; b = e * .99 + 1; } else { const e = 27 + nu * 20 + V * 105 + gr * 3; r = e * 1.03; g = e; b = e * .95; } }
    else if (nom.startsWith('bois')) {   // planches : cernes larges, fibres fines, joints
      const n = 4, a = Math.floor(v * n), dv = v * n - a, z = R(a, 3) * 40, U = u + R(a, 5) * 3, q = F(U * .7 + z, dv * 1.6 + z) * 3.2, ce = .5 + .5 * Math.sin((dv * 5.5 + q) * 6.2832), fi = F(U * 5 + z, v * 190, 3) - .44, fb = F(U * 1.6 + z, v * 46 + z, 4) - .47, po = Math.max(0, N(U * 26 + z, v * 420) - .8) * 1.6, jn = Math.min(1, Math.min(dv, 1 - dv) / .012);
      const t = (.86 + ce * .11 + fi * .34 + fb * .3 - po * .3 + (R(a, 8) - .5) * .14) * (.35 + .65 * jn), B = nom === 'bois' ? [212, 178, 136] : [98, 66, 45]; r = B[0] * t; g = B[1] * (t * .97 + .02); b = B[2] * (t * .93 + .04); }
    else if (nom === 'ardoise') { const s = F(u * 5, v * 9), t = F(u * 40, v * 60, 3), e = 40 + s * 34 + (t - .5) * 26; r = e * .96; g = e; b = e * 1.05; }
    else if (nom === 'beton') { const s = F(u * 3, v * 3), t = F(u * 55, v * 55, 3), e = 158 + (s - .5) * 62 + (t - .5) * 32; r = e; g = e * .985; b = e * .96; }
    else if (nom === 'lin') { const X = Math.sin(i * 1.35) * .5 + .5, Y = Math.sin(j * 1.35) * .5 + .5, e = 208 + (X * Y - .25) * 24 + (F(u * 60, v * 5, 3) + F(u * 5, v * 60, 3) - 1) * 40 + (F(u * 2, v * 2) - .5) * 24; r = e; g = e * .955; b = e * .87; }
    else { const B = UNIS[nom] || UNIS.creme, d = Math.hypot(i / W - .42, v - .36), t = 1.07 - d * .3 + (N(i * .8, j * .8) - .5) * .02 + (F(u * 1.5, v * 1.5) - .5) * .05; r = B[0] * t; g = B[1] * t; b = B[2] * t; }
    p[k] = r; p[k + 1] = g; p[k + 2] = b; p[k + 3] = 255;
  }
  x.putImageData(im, 0, 0); if (!nom.startsWith('studio') && !UNIS[nom]) { const l = x.createLinearGradient(0, 0, W, H); l.addColorStop(0, 'rgba(255,250,240,.16)'); l.addColorStop(1, 'rgba(0,0,0,.26)'); x.fillStyle = l; x.fillRect(0, 0, W, H); }
  if (_d.size > 24) _d.clear(); _d.set(cle, c); return c;
}

// ------------------------------------------------------------------ Détourage du sujet dans l'appareil (U²-Net p, licence Apache 2.0 ; ONNX Runtime, licence MIT)
let _session;
export async function detourer(source, avance = () => {}) {
  avance('Je prépare le détourage (une seule fois, quelques secondes)…');
  _session ||= (async () => { const b = new URL('./vendor/', import.meta.url).href, ort = await import(b + 'ort.wasm.min.mjs'); ort.env.wasm.wasmPaths = b; ort.env.wasm.numThreads = 1; ort.env.wasm.proxy = false; return { ort, s: await ort.InferenceSession.create(b + 'u2netp.onnx', { executionProviders: ['wasm'] }) }; })().catch(e => { _session = null; throw e; });
  const { ort, s } = await _session; avance('Je cherche le sujet de la photo…'); await new Promise(r => setTimeout(r, 30));
  const T = 320, c = document.createElement('canvas'); c.width = c.height = T; const x = c.getContext('2d', { willReadFrequently: true }); x.imageSmoothingQuality = 'high'; x.drawImage(source, 0, 0, T, T);
  const p = x.getImageData(0, 0, T, T).data, f = new Float32Array(3 * T * T); let mx = 1; for (let i = 0; i < p.length; i += 4) mx = Math.max(mx, p[i], p[i + 1], p[i + 2]);
  for (let i = 0; i < T * T; i++) { f[i] = (p[i * 4] / mx - .485) / .229; f[i + T * T] = (p[i * 4 + 1] / mx - .456) / .224; f[i + 2 * T * T] = (p[i * 4 + 2] / mx - .406) / .225; }
  const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', f, [1, 3, T, T]) }), y = r[s.outputNames[0]].data; let a = Infinity, b = -Infinity; for (const v of y) { if (v < a) a = v; if (v > b) b = v; }
  // Bords affinés d'après la photo (filtre guidé), à 640 px
  const k = Math.min(1, 640 / Math.max(source.width, source.height)), W = Math.round(source.width * k), H = Math.round(source.height * k), m0 = document.createElement('canvas'); m0.width = m0.height = T; const mi = m0.getContext('2d').createImageData(T, T);
  for (let i = 0; i < T * T; i++) { const v = (y[i] - a) / Math.max(1e-6, b - a) * 255; mi.data[i * 4] = mi.data[i * 4 + 1] = mi.data[i * 4 + 2] = v; mi.data[i * 4 + 3] = 255; } m0.getContext('2d').putImageData(mi, 0, 0);
  const lire = src => { const z = document.createElement('canvas'); z.width = W; z.height = H; const t = z.getContext('2d', { willReadFrequently: true }); t.imageSmoothingQuality = 'high'; t.drawImage(src, 0, 0, W, H); return t.getImageData(0, 0, W, H).data; };
  const I = new Float32Array(W * H), P = new Float32Array(W * H), di = lire(source), dp = lire(m0); let part = 0; for (let i = 0; i < W * H; i++) { I[i] = (di[i * 4] * .3 + di[i * 4 + 1] * .59 + di[i * 4 + 2] * .11) / 255; P[i] = dp[i * 4] / 255; part += P[i]; }
  const Q = guide(I, P, W, H, Math.max(3, Math.round(Math.max(W, H) / 110)), 2e-4), o = document.createElement('canvas'); o.width = W; o.height = H; const ox = o.getContext('2d'), oi = ox.createImageData(W, H);
  for (let i = 0; i < W * H; i++) { const v = Math.max(0, Math.min(1, (Q[i] - .06) / .88)) * 255; oi.data[i * 4] = oi.data[i * 4 + 1] = oi.data[i * 4 + 2] = v; oi.data[i * 4 + 3] = 255; } ox.putImageData(oi, 0, 0);
  let mxx = 0, myy = 0; for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { mxx += P[j * W + i] * i; myy += P[j * W + i] * j; }
  o.sujet = part / (W * H); o.cx = mxx / Math.max(1, part) / W; o.cy = myy / Math.max(1, part) / H; return o;
}
function boite(a, W, H, r) { const o = new Float32Array(W * H), t = new Float32Array(W * H); for (let y = 0; y < H; y++) { let s = 0, n = 0; for (let x = -r; x < W; x++) { if (x + r < W) { s += a[y * W + x + r]; n++; } if (x - r - 1 >= 0) { s -= a[y * W + x - r - 1]; n--; } if (x >= 0) t[y * W + x] = s / n; } } for (let x = 0; x < W; x++) { let s = 0, n = 0; for (let y = -r; y < H; y++) { if (y + r < H) { s += t[(y + r) * W + x]; n++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * W + x]; n--; } if (y >= 0) o[y * W + x] = s / n; } } return o; }
function guide(I, P, W, H, r, eps) { const n = W * H, m = f => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = f(i); return boite(a, W, H, r); }, mI = m(i => I[i]), mP = m(i => P[i]), cIP = m(i => I[i] * P[i]), cII = m(i => I[i] * I[i]), a = new Float32Array(n), b = new Float32Array(n); for (let i = 0; i < n; i++) { a[i] = (cIP[i] - mI[i] * mP[i]) / (cII[i] - mI[i] * mI[i] + eps); b[i] = mP[i] - a[i] * mI[i]; } const A = boite(a, W, H, r), B = boite(b, W, H, r), q = new Float32Array(n); for (let i = 0; i < n; i++) q[i] = A[i] * I[i] + B[i]; return q; }

// Efface une petite tache (miette, goutte sur le bord de l'assiette) en prolongeant ce qui l'entoure
export function effacerTache(c, X, Y, r) {
  r = Math.max(3, Math.round(r)); const x0 = Math.max(0, Math.round(X - r * 2)), y0 = Math.max(0, Math.round(Y - r * 2)), w = Math.min(c.width - x0, r * 4), h = Math.min(c.height - y0, r * 4); if (w < 4 || h < 4) return;
  const x = c.getContext('2d', { willReadFrequently: true }), im = x.getImageData(x0, y0, w, h), p = im.data, cx = X - x0, cy = Y - y0, A = [], NB = 40;
  for (let i = 0; i < NB; i++) { const t = i / NB * 6.2832, s = [0, 0, 0]; let n = 0; for (let k = 1.05; k < 1.45; k += .1) { const a = Math.round(cx + Math.cos(t) * r * k), b = Math.round(cy + Math.sin(t) * r * k); if (a < 0 || b < 0 || a >= w || b >= h) continue; const j = (b * w + a) * 4; s[0] += p[j]; s[1] += p[j + 1]; s[2] += p[j + 2]; n++; } if (n) A.push([Math.cos(t) * r * 1.2, Math.sin(t) * r * 1.2, s.map(v => v / n)]); }
  const med = [0, 1, 2].map(k => A.map(a => a[2][k]).sort((u, v) => u - v)[A.length >> 1]), B = A.filter(a => Math.abs(a[2][0] - med[0]) + Math.abs(a[2][1] - med[1]) + Math.abs(a[2][2] - med[2]) < 110), L = B.length > 8 ? B : A;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const dx = i - cx, dy = j - cy, d = Math.hypot(dx, dy); if (d > r * 1.08) continue; let sw = 0; const s = [0, 0, 0]; for (const [u, v, q] of L) { const e = 1 / ((dx - u) ** 2 + (dy - v) ** 2 + 1); sw += e; s[0] += q[0] * e; s[1] += q[1] * e; s[2] += q[2] * e; } const f = d < r * .8 ? 1 : Math.max(0, 1 - (d - r * .8) / (r * .28)), g = (Math.random() - .5) * 5, z = (j * w + i) * 4; for (let k = 0; k < 3; k++) p[z + k] = p[z + k] * (1 - f) + (s[k] / sw + g) * f; }
  x.putImageData(im, x0, y0);
}
