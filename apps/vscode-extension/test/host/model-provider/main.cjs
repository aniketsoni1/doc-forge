'use strict';
/**
 * Offers one language model, so that the suite can use the language model API of
 * the editor without an account. The model writes down what it was asked and
 * always gives the same answer.
 */
const vscode = require('vscode');

const requests = [];
const model = {
  id: 'echo',
  name: 'Echo',
  family: 'echo',
  version: '1',
  maxInputTokens: 10_000,
  maxOutputTokens: 1_000,
  capabilities: {}
};
const textOf = (message) => message.content.map((part) => part.value ?? '').join('');

exports.activate = (context) => {
  // Editors before 1.104 have no such API.
  if (typeof vscode.lm?.registerLanguageModelChatProvider !== 'function') return { available: false, requests };
  context.subscriptions.push(
    vscode.lm.registerLanguageModelChatProvider('docforge-test', {
      provideLanguageModelChatInformation: async () => [model],
      provideTokenCount: async (_model, text) => String(text?.content ?? text).length / 4,
      provideLanguageModelChatResponse: async (_model, messages, _options, progress) => {
        requests.push(messages.map(textOf).join('\n'));
        for (const part of ['# Testing\n\n', 'This was written by ', 'the echo model.\n']) {
          progress.report(new vscode.LanguageModelTextPart(part));
        }
      }
    })
  );
  return { available: true, requests };
};
