import NodePtcRuntime from '@deepseek-ai/dsh-ptc-runtime-node'

/** Keep the session's SSH policy for tool calls. Only the interpreter's chdir
 * is local, relative to its private working directory allocated at spawn. */
export default class WorkspacePtcRuntime extends NodePtcRuntime {
  override get executionInstructions() {
    return super.executionInstructions + '\nThis interpreter has private temporary storage. Use the provided tools for all workspace files and shell commands over SSH.'
  }

  override run(spec: Parameters<NodePtcRuntime['run']>[0]): ReturnType<NodePtcRuntime['run']> {
    return super.run({ ...spec, cwd: '/proc/self/cwd' })
  }
}
