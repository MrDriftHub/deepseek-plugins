// Official DeepSeek home whale; source SHA-256 8f2236aa85b78b931e5bce7bb428cd6c4e8a1de8c0c3aac0d13c452f4c4264e0. See LICENSE.
/** Fixed artwork choices for the official home whale. */
/** The official artwork; these values are part of the design, not deployment settings. */
export const WHALE_ARTWORK = {
    activeOpacity: 0.65,
    fontSize: 7,
    phrases: [
        '// Everything is a plugin', 'ctx.plugin(Agent)', 'await agent.run()',
        'ctx.on("turn/end", next)', 'const tools = ctx.tools', 'await session.append(event)',
        'return next()', 'ctx.effect(() => dispose)', 'const { skills } = ctx',
        'yield tool.result', 'type Context = Harness', 'MCP.connect()',
        'useSession()', 'const workspace = cwd', 'await runtime.start()', '// Creator Mode',
    ],
    frameRate: 24,
    rippleDurationMs: 5700,
};
