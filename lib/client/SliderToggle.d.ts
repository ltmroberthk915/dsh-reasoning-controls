import type { ModelsPageInjection } from './injection/models-page.js';
export interface SliderToggleProps {
    t: (key: string) => string;
    page: ModelsPageInjection;
}
export declare function SliderToggle({ t, page }: SliderToggleProps): import("react").JSX.Element;
