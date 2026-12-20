import { createUserMessage } from '@deepseek-ai/dsh-llm'
import manifest from './package.json' with { type: 'json' }
import { registerAgent } from './agent.js'
import { registerViewer } from './viewer.js'
import { librarySettings, registerSettings } from './settings.js'

export const name = 'ai-memory-engine'
export const inject = ['tools', 'systemPrompt']

export function apply(ctx, config = {}) {
  const profile = ctx.get?.('profileContext')
  const settings = librarySettings(profile?.dir, config, manifest.version, ctx.logger, profile?.name === 'desktop')
  ctx.on('dispose', settings.dispose)
  ctx.inject(['connection'], child => {
    registerSettings(child, settings)
    registerViewer(child, () => settings.current().dir, settings.info)
  })
  registerAgent(ctx, settings.current().dir, createUserMessage, config.gitSync, undefined, settings)
}
