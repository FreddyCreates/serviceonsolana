#include <stdint.h>
#ifdef __wasm_simd128__
#include <wasm_simd128.h>
#endif
#ifndef MODE
#define MODE 0
#endif
static uint32_t step(uint32_t s){return s*1664525u+1013904223u;}
static int event(uint32_t a,uint32_t b,uint32_t c,uint32_t t){
#if MODE==0
 return (5u*a+3u*b+2u*c)/10u>=t;
#elif MODE==1
 return a%100u+(b<1000u?c%100u:0u)>t;
#else
 return a<t/10u||(b<t&&c<t);
#endif
}
#ifdef __wasm_simd128__
static v128_t advance(v128_t s,uint32_t a,uint32_t b){return wasm_i32x4_add(wasm_i32x4_mul(s,wasm_i32x4_splat(a)),wasm_i32x4_splat(b));}
static v128_t reduce(v128_t v,int n){v128_t k=wasm_i32x4_splat(n);return wasm_i32x4_sub(v,wasm_v128_and(wasm_i32x4_ge(v,k),k));}
static v128_t mod10000(v128_t v){return reduce(reduce(reduce(v,40000),20000),10000);}
#if MODE==1
static v128_t mod100(v128_t v){for(int k=6400;k>=100;k/=2)v=reduce(v,k);return v;}
#endif
static v128_t events(v128_t a,v128_t b,v128_t c,int t){
 v128_t k=wasm_i32x4_splat(t);
#if MODE==0
 v128_t loss=wasm_i32x4_add(wasm_i32x4_add(wasm_i32x4_mul(a,wasm_i32x4_splat(5)),wasm_i32x4_mul(b,wasm_i32x4_splat(3))),wasm_i32x4_mul(c,wasm_i32x4_splat(2)));
 return wasm_i32x4_ge(loss,wasm_i32x4_splat(t*10));
#elif MODE==1
 return wasm_i32x4_gt(wasm_i32x4_add(mod100(a),wasm_v128_and(wasm_i32x4_lt(b,wasm_i32x4_splat(1000)),mod100(c))),k);
#else
 return wasm_v128_or(wasm_i32x4_lt(a,wasm_i32x4_splat(t/10)),wasm_v128_and(wasm_i32x4_lt(b,k),wasm_i32x4_lt(c,k)));
#endif
}
#endif
int run(int seed,int samples,int threshold){
 if(samples<1||samples>1000000||threshold<0||threshold>10000)return -1;
 uint32_t s=(uint32_t)seed;int total=0,i=0;
#ifdef __wasm_simd128__
 v128_t lanes=wasm_i32x4_make(s,s*2940799637u+3519870697u,s*3211393721u+2670642822u,s*2184914861u+2180890343u),count=wasm_i32x4_splat(0);
 for(;i+4<=samples;i+=4){
  v128_t a=advance(lanes,1664525u,1013904223u),b=advance(a,1664525u,1013904223u),c=advance(b,1664525u,1013904223u);
  count=wasm_i32x4_sub(count,events(mod10000(wasm_u32x4_shr(a,16)),mod10000(wasm_u32x4_shr(b,16)),mod10000(wasm_u32x4_shr(c,16)),threshold));
  s=(uint32_t)wasm_i32x4_extract_lane(c,3);lanes=advance(lanes,2941245873u,3167820124u);
 }
 total=wasm_i32x4_extract_lane(count,0)+wasm_i32x4_extract_lane(count,1)+wasm_i32x4_extract_lane(count,2)+wasm_i32x4_extract_lane(count,3);
#endif
 for(;i<samples;i++){s=step(s);uint32_t a=(s>>16)%10000u;s=step(s);uint32_t b=(s>>16)%10000u;s=step(s);uint32_t c=(s>>16)%10000u;total+=event(a,b,c,(uint32_t)threshold);}
 return total;
}
