# PRD-44: Fast Website — React Comparison Page

## Goal
Comprehensive, fair comparison between Fast and React (including React 19 + Compiler) that demonstrates the architectural differences in rendering model, state management, and full-stack capabilities.

## Sections
1. **Rendering Model** — Virtual DOM + diffing vs fine-grained signals. Explain React Compiler's auto-memoization and why it doesn't change the underlying re-render architecture.
2. **Code Comparisons** — Side-by-side examples:
   - Counter (useState vs state)
   - Derived state (useMemo vs compute)
   - Global state (Context/Redux vs module-level store)
   - Forms (React Hook Form vs form())
   - Data fetching (TanStack Query vs query())
   - Expensive sibling problem (React re-renders siblings, Fast doesn't)
3. **Feature Matrix** — Table comparing React 18, React 19+Compiler, and Fast across all dimensions
4. **What React Compiler Does and Doesn't Do** — Honest breakdown of auto-memoization limits
5. **Full-Stack Comparison** — Next.js assembly vs Fast batteries-included

## Tone
Technical, fair, evidence-based. Acknowledge React's strengths (ecosystem, community, maturity). Focus on architectural differences, not marketing claims.
