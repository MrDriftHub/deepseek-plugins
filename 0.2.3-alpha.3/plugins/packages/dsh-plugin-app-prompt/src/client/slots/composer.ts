import type { SlotsService } from '../index'
import type { PermissionHandle } from '../state/permission'
import { NS } from '../locales/messages'
import type { Context } from '../../contracts/runtime'
import { EnhancerButton } from '../composer/EnhancerButton'
import { workspaceContext } from '../composer/context'

export function mountComposer(ctx: Context, slots: SlotsService, permission: PermissionHandle) {
  return slots.inject('conversation.input.right', () => slots.register({
    name: 'conversation.input.right', id: 'app-prompt', order: 20, locale: NS,
    inject: (sessionId: string) => ({
      sessionId, permission,
      getWorkspaceContext: (id: string, config: Parameters<typeof workspaceContext>[2]) => workspaceContext(ctx, id, config),
    }),
  }, EnhancerButton))
}
