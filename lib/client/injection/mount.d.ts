import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
/** Render-failure boundary: surfaces the cause instead of an empty root. */
export declare class EffortBoundary extends Component<{
    children?: ReactNode;
    fallbackText: string;
}, {
    error: string | null;
}> {
    state: {
        error: string | null;
    };
    static getDerivedStateFromError(error: unknown): {
        error: string;
    };
    componentDidCatch(error: unknown, info: ErrorInfo): void;
    render(): ReactNode;
}
