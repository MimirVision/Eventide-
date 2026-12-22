/// <reference types="vite/client" />
declare const __PREVIEW__: boolean;
interface Window {
  claude?: {
    use?(name: string): Promise<any>;
    hot?: { snapshot(f: () => unknown): void; ready(f: (state?: any) => void): void };
  };
}
