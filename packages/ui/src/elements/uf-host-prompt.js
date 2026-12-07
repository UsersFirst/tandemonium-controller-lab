// @ts-check
// ============================================================
// <uf-host-prompt> — the host prompt: the host's controller is gone.
// ============================================================
//
//   <uf-host-prompt who="Player 1" controller="controller" reason="unavailable" open></uf-host-prompt>
//   <uf-host-prompt who="Player 1" controller="phone" qr="https://…/remote/?pad=…" open></uf-host-prompt>
//   <uf-host-prompt who="Player 2" reason="left" open></uf-host-prompt>
//
// One player, the host, leads a game: their controller drives its menus
// (docs/CONTROLLERS-AND-PLAYERS.md, *Host*; lab #196). When the host's
// controller has been Unavailable for the lab's 10 s, or the host left, the
// game shows this: connect it again, or press a button on any controller.
// controller-core decides when (`mgr.hostPrompt`, 'host-prompt-changed') and
// who takes the role on a press; this element only says so, and offers DONE.
//
// The words follow the house rules: "connect", "phone as controller" /
// "phone controller"; never "remote", "plug in", "hook up" or "pair".
// `heading` and `message` replace the default words (a game that adds its own
// rule, e.g. "to play as Player 1"). With `qr`, a phone can connect from the
// code. A press is the way out, so Back and Escape do not close it: only DONE
// does (event uf-host-prompt:done; the host calls mgr.dismissHostPrompt()).
// Sized for a TV at 1920×1080 and for a phone held sideways (844×390): on a
// short screen the code shrinks and the card scrolls if it must.

import { UfElement, prop, esc } from '../uf-element.js';
import './uf-button.js';
import './uf-qr.js';

/**
 * The prompt's words for who, what they had and why.
 * @param {{ who?: string, controller?: 'controller'|'phone', reason?: 'unavailable'|'left', qr?: boolean }} o
 * @returns {{ heading: string, message: string }}
 */
export function hostPromptWords({ who = 'Player 1', controller = 'controller', reason = 'unavailable', qr = false } = {}) {
  const name = who || 'The host';
  const press = 'press a button on any controller to lead the game';
  if (reason === 'left') {
    return {
      heading: `${name} left`,
      message: `Press a button on any controller to lead the game${qr ? ', or scan the code to use your phone as a controller' : ''}.`,
    };
  }
  if (controller === 'phone') {
    return {
      heading: `${name}’s phone controller disconnected`,
      message: `Connect the phone again${qr ? ' (scan the code)' : ''}, or ${press}.`,
    };
  }
  return { heading: `${name}’s controller disconnected`, message: `Connect it again, or ${press}.` };
}

export class UfHostPrompt extends UfElement {
  /** @override */ static tag = 'uf-host-prompt';

  /** @override */ static props = {
    who: prop.string('Player 1'),
    controller: prop.enum(/** @type {const} */ (['controller', 'phone']), 'controller'),
    reason: prop.enum(/** @type {const} */ (['unavailable', 'left']), 'unavailable'),
    heading: prop.string(''),
    message: prop.string(''),
    qr: prop.string(''),
    doneLabel: prop.string('DONE'),
    open: prop.boolean(false),
  };

  /** @override */ static styles = `
    uf-host-prompt { position: fixed; inset: 0; z-index: var(--uf-z-modal); display: none;
      background: var(--uf-color-scrim); font-family: var(--uf-font-ui); color: var(--uf-color-fg); }
    uf-host-prompt[open] { display: grid; place-items: center; }
    uf-host-prompt .uf-host-prompt__card { box-sizing: border-box; display: grid; gap: var(--uf-space-4); justify-items: center; text-align: center;
      width: min(36em, calc(100% - 2 * var(--uf-space-5))); max-height: calc(100dvh - 2 * var(--uf-space-4)); overflow-y: auto;
      padding: var(--uf-space-5) var(--uf-space-6); border-radius: var(--uf-radius-lg); font-size: var(--uf-size-md);
      background: var(--uf-color-surface); border: 1px solid var(--uf-color-line-soft); box-shadow: var(--uf-shadow-card); }
    uf-host-prompt .uf-host-prompt__heading { margin: 0; font: 800 var(--uf-size-2xl)/1.15 var(--uf-font-ui); }
    uf-host-prompt .uf-host-prompt__message { margin: 0; font-size: var(--uf-size-lg); line-height: 1.4; color: var(--uf-color-fg-muted); max-width: 30em; }
    @media (max-height: 520px) {
      uf-host-prompt .uf-host-prompt__card { gap: var(--uf-space-2); padding: var(--uf-space-3) var(--uf-space-5); }
      uf-host-prompt .uf-host-prompt__heading { font-size: var(--uf-size-lg); }
      uf-host-prompt .uf-host-prompt__message { font-size: var(--uf-size-sm); }
    }
  `;

  #wired = false;

  /** @returns {string} */ get who() { return this.get('who'); }
  /** @param {string} v */ set who(v) { this.set('who', v); }

  /** @returns {'controller' | 'phone'} */ get controller() { return this.get('controller'); }
  /** @param {'controller' | 'phone'} v */ set controller(v) { this.set('controller', v); }

  /** @returns {'unavailable' | 'left'} */ get reason() { return this.get('reason'); }
  /** @param {'unavailable' | 'left'} v */ set reason(v) { this.set('reason', v); }

  /** @returns {string} */ get heading() { return this.get('heading'); }
  /** @param {string} v */ set heading(v) { this.set('heading', v); }

  /** @returns {string} */ get message() { return this.get('message'); }
  /** @param {string} v */ set message(v) { this.set('message', v); }

  /** A link a phone opens to connect (drawn as a QR code). @returns {string} */ get qr() { return this.get('qr'); }
  /** @param {string} v */ set qr(v) { this.set('qr', v); }

  /** @returns {string} */ get doneLabel() { return this.get('doneLabel'); }
  /** @param {string} v */ set doneLabel(v) { this.set('doneLabel', v); }

  /** @returns {boolean} */ get open() { return this.get('open'); }
  /** @param {boolean} v */ set open(v) { this.set('open', v); }

  /** @override */
  onConnect() {
    if (this.#wired) return;
    this.#wired = true;
    this.addEventListener('click', (e) => {
      if ((/** @type {HTMLElement} */ (e.target)).closest('.uf-host-prompt__done')) this.emit('uf-host-prompt:done', {});
    });
  }

  /** @override */
  render() {
    const words = hostPromptWords({ who: this.who, controller: this.controller, reason: this.reason, qr: !!this.qr });
    const heading = this.heading || words.heading;
    const message = this.message || words.message;
    const short = typeof window !== 'undefined' && window.innerHeight <= 520;
    return `<div class="uf-host-prompt__card" role="alertdialog" aria-modal="true" aria-label="${esc(heading)}">`
      + `<h2 class="uf-host-prompt__heading">${esc(heading)}</h2>`
      + (this.qr ? `<uf-qr value="${esc(this.qr)}" size="${short ? 150 : 280}"></uf-qr>` : '')
      + `<p class="uf-host-prompt__message">${esc(message)}</p>`
      + `<uf-button variant="accent" class="uf-host-prompt__done">${esc(this.doneLabel)}</uf-button>`
      + `</div>`;
  }
}

UfHostPrompt.define();
