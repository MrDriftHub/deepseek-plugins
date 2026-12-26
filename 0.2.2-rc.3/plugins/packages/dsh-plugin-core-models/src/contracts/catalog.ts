export interface CatalogGroup {
  provider: string
  name: string
  models: CatalogModel[]
}

export interface CatalogModel {
  id: string
  name: string
  baseURL?: string
  contextWindow?: number
  maxTokens?: number
}
