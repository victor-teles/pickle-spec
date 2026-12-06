# Studio

TanStack Start on Rsbuild. Same-origin RPC uses typed server functions; raw
HTTP such as downloads uses server routes. Keep route and server-function
modules thin and put transport-free behavior in focused services.

Feature code (components, hooks, contracts, server functions, HTTP routes,
tests) lives in `src/features/<feature>`. `src/components`, `src/hooks`, and
`src/lib` hold only primitives proven across features. `src/server` holds
transport, security, composition, and lifecycle. The CLI owns the process.

UI is shadcn Mira (`base-mira`). When `src/components/ui` lacks a primitive,
find it with `bunx shadcn@latest search <name>` and add it with
`bunx shadcn@latest add <name>` from `packages/studio`. Edit the generated
file only for a domain variant.
