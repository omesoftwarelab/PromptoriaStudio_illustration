'use strict';
// Original implementation of two-phase texture advection and masked compositing.
window.DriftPreview = class {
    constructor(w, h, map, mw, mh) {
        this.canvas = document.createElement('canvas');
        this.canvas.width = w;
        this.canvas.height = h;
        const g = this.gl = this.canvas.getContext('webgl2', { alpha: false, preserveDrawingBuffer: true });
        if (!g) throw Error('WebGL 2を利用できません。');
        const shader = (type, src) => {
            const s = g.createShader(type);
            g.shaderSource(s, src);
            g.compileShader(s);
            if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw Error(g.getShaderInfoLog(s));
            return s;
        };
        const p = this.program = g.createProgram();
        const vs = shader(g.VERTEX_SHADER, `#version 300 es
    out vec2 uv; void main(){vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=vec2(v.x,1.0-v.y);gl_Position=vec4(v*2.0-1.0,0,1);}`);
        const fs = shader(g.FRAGMENT_SHADER, `#version 300 es
    precision highp float; in vec2 uv; out vec4 color;
    uniform sampler2D original,current,field,params; uniform vec2 amplitude; uniform float time; uniform bool replaceOn,driftOn;
    void main(){vec4 m=texture(field,uv);vec3 b=replaceOn?texture(original,uv).rgb:texture(current,uv).rgb;
      if(driftOn){vec2 par=texture(params,uv).rg;float phase=fract(time*par.r*5.0);vec2 d=(m.rg*255.0-128.0)/127.0*amplitude*par.g*10.0;float q=fract(phase+0.5);float a=1.0-abs(2.0*phase-1.0);
        vec3 c1=replaceOn?texture(original,uv-d*phase).rgb:texture(current,uv-d*phase).rgb;
        vec3 c2=replaceOn?texture(original,uv-d*q).rgb:texture(current,uv-d*q).rgb;
        b=mix(b,mix(c2,c1,a),m.b);}
      if(replaceOn)b=mix(b,texture(current,uv).rgb,m.a);color=vec4(b,1.0);}`);
        g.attachShader(p, vs);
        g.attachShader(p, fs);
        g.linkProgram(p);
        g.deleteShader(vs);
        g.deleteShader(fs);
        if (!g.getProgramParameter(p, g.LINK_STATUS)) throw Error(g.getProgramInfoLog(p));
        g.useProgram(p);
        this.textures = ['original', 'current', 'field', 'params'].map((name, i) => {
            const t = g.createTexture();
            g.activeTexture(g.TEXTURE0 + i);
            g.bindTexture(g.TEXTURE_2D, t);
            for (const [k, v] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, v);
            g.uniform1i(g.getUniformLocation(p, name), i);
            return t;
        });
        g.pixelStorei(g.UNPACK_COLORSPACE_CONVERSION_WEBGL, g.NONE);
        const field = new Uint8Array(mw * mh * 4), params = new Uint8Array(mw * mh * 2);
        for (let i = 0; i < mw * mh; i++) {
            field.set(map.subarray(i * 6, i * 6 + 4), i * 4);
            params.set(map.subarray(i * 6 + 4, i * 6 + 6), i * 2);
        }
        g.pixelStorei(g.UNPACK_ALIGNMENT, 1);
        g.activeTexture(g.TEXTURE2);
        g.bindTexture(g.TEXTURE_2D, this.textures[2]);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, mw, mh, 0, g.RGBA, g.UNSIGNED_BYTE, field);
        g.activeTexture(g.TEXTURE3);
        g.bindTexture(g.TEXTURE_2D, this.textures[3]);
        g.texImage2D(g.TEXTURE_2D, 0, g.RG8, mw, mh, 0, g.RG, g.UNSIGNED_BYTE, params);
        this.uniform = Object.fromEntries(['amplitude', 'time', 'replaceOn', 'driftOn'].map(k => [k, g.getUniformLocation(p, k)]));
    }
    draw(base, current, t, c) {
        const g = this.gl, w = this.canvas.width, h = this.canvas.height, u = this.uniform;
        g.useProgram(this.program);
        g.viewport(0, 0, w, h);
        for (const [i, im] of [[0, base], [1, current]]) {
            g.activeTexture(g.TEXTURE0 + i);
            g.bindTexture(g.TEXTURE_2D, this.textures[i]);
            g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, im);
        }
        const a = Math.min(w, h) / 100;
        g.uniform2f(u.amplitude, a / w, a / h);
        g.uniform1f(u.time, t);
        g.uniform1i(u.replaceOn, +c.replace);
        g.uniform1i(u.driftOn, +c.drift);
        g.drawArrays(g.TRIANGLES, 0, 3);
        return this.canvas;
    }
    dispose() {
        const g = this.gl;
        for (const t of this.textures) g.deleteTexture(t);
        g.deleteProgram(this.program);
    }
};
