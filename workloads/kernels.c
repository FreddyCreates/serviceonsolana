typedef unsigned int u32;
static u32 next(u32 *state) { *state = *state * 1664525u + 1013904223u; return *state >> 16; }
#ifndef MODE
#define MODE 0
#endif
#if MODE == 3
int run(int a, int b) { return a + b; }
#else
int run(int seed, int samples, int threshold) {
    if (samples < 1 || samples > 1000000 || threshold < 0 || threshold > 10000) return -1;
    u32 s = (u32)seed, total = 0;
    for (int i=0; i<samples; i++) {
        u32 a=next(&s)%10000u, b=next(&s)%10000u, c=next(&s)%10000u;
#if MODE == 0
        // Three-factor stylized portfolio loss, in basis points; count tail events.
        u32 loss=(5u*a+3u*b+2u*c)/10u;
        total += loss >= (u32)threshold;
#elif MODE == 1
        // Unit demand under ordinary demand plus intermittent demand spikes.
        u32 demand=(a%100u)+(b<1000u?c%100u:0u);
        total += demand > (u32)threshold;
#else
        // Shared outage or simultaneous failure of two redundant components.
        total += (a < (u32)threshold/10u) || (b < (u32)threshold && c < (u32)threshold);
#endif
    }
    return (int)total;
}
#endif
