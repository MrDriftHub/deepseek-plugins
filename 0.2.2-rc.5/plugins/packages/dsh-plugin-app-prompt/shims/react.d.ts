/**
 * Declaration of the React surface this plugin's browser half uses.
 *
 * React arrives from the Host's shared module table at runtime; the plugin
 * compiles against this local description instead of installing React types.
 */

declare module 'react' {
  export interface ReactElement {
    readonly type?: unknown
    readonly props?: Record<string, unknown>
  }

  export type ReactNode = ReactElement | string | number | boolean | null | undefined | readonly ReactNode[]

  export interface MutableRefObject<T> {
    current: T
  }

  export function useId(): string
  export interface FormEvent<T = Element> { currentTarget: T; preventDefault(): void }
  export interface ChangeEvent<T = Element> {
    currentTarget: T
    target: T & { value: string }
  }

  export interface KeyboardEvent<T = Element> {
    key: string
    nativeEvent: { isComposing?: boolean }
    repeat: boolean
    shiftKey: boolean
    ctrlKey: boolean
    metaKey: boolean
    altKey: boolean
    defaultPrevented: boolean
    preventDefault(): void
    stopPropagation(): void
    currentTarget: T
    target: EventTarget | null
  }

  export function useState<T>(initial: T | (() => T)): [T, (next: T | ((current: T) => T)) => void]
  export function useEffect(effect: () => void | (() => void), deps?: readonly unknown[]): void
  export function useRef<T>(initial: T): MutableRefObject<T>
  export function useMemo<T>(factory: () => T, deps: readonly unknown[]): T
  export function useSyncExternalStore<T>(
    subscribe: (listener: () => void) => () => void,
    getSnapshot: () => T,
    getServerSnapshot?: () => T,
  ): T
  export function createElement(type: unknown, props?: Record<string, unknown> | null, ...children: unknown[]): ReactElement

  export namespace JSX {
    interface Element extends ReactElement {}
    interface IntrinsicElements {
      [name: string]: Record<string, unknown>
    }
    interface ElementChildrenAttribute {
      children: unknown
    }
  }
}

declare module 'react-dom' {
  export function createPortal(children: import('react').ReactNode, container: Element): import('react').ReactElement
}

declare module 'react/jsx-runtime' {
  export namespace JSX {
    interface Element extends import('react').ReactElement {}
    interface IntrinsicElements {
      [name: string]: Record<string, unknown>
    }
    interface ElementChildrenAttribute {
      children: unknown
    }
  }
  export const Fragment: unknown
  export function jsx(type: unknown, props: unknown, key?: unknown): import('react').ReactElement
  export function jsxs(type: unknown, props: unknown, key?: unknown): import('react').ReactElement
}
