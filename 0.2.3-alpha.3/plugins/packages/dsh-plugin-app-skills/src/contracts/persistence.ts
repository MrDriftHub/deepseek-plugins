export interface MarketSkill {
  id: string
  name: string
  description: string
  hasIcon: boolean
  downloads: number
  uses: number
  /** Catalog listings carry the current caller's permission for this publication. */
  canDelete?: boolean
}

export interface PersonalSkill {
  id: string
  skillId: string
  name: string
  description: string
  hasIcon: boolean
  enabled: boolean
  uses: number
  fileCount?: number
  bytes?: number
  installedAt?: number
}

export interface BlobDescriptor { size: number; sha256: string }
export interface PackageRecord {
  id: string
  name: string
  description: string
  filename: string
  publisherId: string
  createdAt: number
  removedAt?: number
  archive: BlobDescriptor
  icon?: BlobDescriptor & { type: string }
}

export interface SkillIcon { type: string; bytes: Uint8Array }

export interface SkillPublish {
  name: string
  description: string
  filename: string
  publisherId: string
  zip: Uint8Array
  icon?: SkillIcon
}

export interface PublicationActor {
  readonly accountId: string
  readonly canPublish: boolean
  readonly admin: boolean
}

export interface InstallationInput {
  scope: 'project' | 'personal'
  projectId?: string
  workspaceId?: string
  directory?: string
  skillId: string
  userId: string
  name: string
  description: string
  whenToUse?: string
  invocation: { modelInvocable: boolean; userInvocable: boolean }
  contentDigest: string
  files?: readonly InstallationFile[]
}

export interface InstallationFile { path: string; size: number }

export interface InstallationRecord extends InstallationInput {
  id: string
  status: 'pending' | 'installed' | 'removed'
  /** Location relative to the account home. Set for live installations. */
  relativePath?: string
  enabled: boolean
  createdAt: number
  /** Most recent successful file publication. Pending reinstallations retain the prior timestamp. */
  installedAt?: number
}

export interface UsageObservation {
  readonly installation: Readonly<InstallationRecord>
  record(eventId: string): Promise<void>
}

export interface InstallReservation {
  status: 'new' | 'resume' | 'installed'
  installation: InstallationRecord
}

export interface MarketRepository {
  list(actor?: PublicationActor): Promise<MarketSkill[]>
  publish(input: SkillPublish): Promise<MarketSkill>
  removePublication(id: string, authorize: () => Promise<PublicationActor>): Promise<void>
  readArchive(id: string): Promise<Uint8Array | undefined>
  readPublishedArchive(id: string): Promise<Uint8Array | undefined>
  readIcon(id: string, accountId?: string): Promise<SkillIcon | undefined>
  verifyInstallationTarget(input: InstallationInput): Promise<void>
  reserveInstallation(input: InstallationInput, beforeNewReservation?: () => Promise<void>): Promise<InstallReservation>
  completeInstallation(id: string): Promise<InstallationRecord>
  installations(userId: string): Promise<InstallationRecord[]>
  installation(userId: string, id: string): Promise<(InstallationRecord & { uses: number }) | undefined>
  listPersonal(userId: string): Promise<PersonalSkill[]>
  setInstallationEnabled(userId: string, id: string, enabled: boolean): Promise<InstallationRecord>
  removeInstallation(userId: string, id: string): Promise<void>
  observeUsage(userId: string, name: string): Promise<UsageObservation[]>
  close(): Promise<void>
}

/** The business plugin owns validation, permission checks and destination rules. */
export interface SkillBindings {
  error(code: string, status?: number): Error
  digest(input: Uint8Array | string): string
  createRelease(input: SkillPublish): PackageRecord
  publicationKey(row: PackageRecord): string
  canRemovePublication(row: { publisherId: string }, actor: PublicationActor): boolean
  installTarget(input: InstallationInput): string
  createInstallation(input: InstallationInput): InstallationRecord
  checkInstallation(input: InstallationInput, existing: InstallationRecord): void
  relativeSkillDirectory(name: string, enabled: boolean, directory?: string): string
}
export interface SkillsPersistenceV1 {
  readonly version: 1
  open(bindings: SkillBindings): Promise<MarketRepository>
}
