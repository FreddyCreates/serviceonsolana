# Developer finance API

GET /api/catalog lists fee, fx and allocation. POST /api/tools/{id}/run executes the same calculation on Node and Vercel. Amounts are integer minor units; fees round half-up, FX target and allocations round down. FX rates are supplied by callers, never live quotes. No payments, custody or conversion. Do not submit customer secrets. These are reusable stateless services for independent developers; SENDA may meter access using its commercial gateway.
