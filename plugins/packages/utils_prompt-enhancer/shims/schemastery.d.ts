/**
 * Declaration of the configuration-schema module the Host provides at runtime.
 *
 * The plugin ships as an installed profile package: `@deepseek-ai/schemastery`
 * resolves from the DSH installation, so this file describes only the builder
 * calls the plugin uses.
 */
declare module '@deepseek-ai/schemastery' {
  export interface Field<T> {
    default(value: T): Field<T>
    min(value: number): Field<T>
    max(value: number): Field<T>
    step(value: number): Field<T>
    role(name: string): Field<T>
    volatile(): Field<T>
  }

  export interface SchemaObject<T> {
    (value?: unknown): T
  }

  export interface SchemaFactory {
    object<T>(fields: Record<string, unknown>): SchemaObject<T>
    string(): Field<string>
    number(): Field<number>
    boolean(): Field<boolean>
    array<T>(item: unknown): Field<readonly T[]>
    union<T extends string>(values: readonly T[]): Field<T>
  }

  const Schema: SchemaFactory
  export default Schema
}
