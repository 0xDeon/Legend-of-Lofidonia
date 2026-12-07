import './style.css';
import { audio, music } from './engine/audio';
import { createApp, type App } from './engine/sceneManager';
import { initQuality } from './engine/quality';
import { loader, nextPaint } from './engine/loader';
import { createGameView } from './game/GameScene';
import { saveSelection } from './game/selection';
import { createMenuView } from './menu/MenuScene';
import type { Selection } from './data/types';
import type { SessionStart } from './net/client';

let app: App;

// Interface sounds for every button, menu and HUD alike.
const ui = document.getElementById('ui')!;
let hovered: Element | null = null;
ui.addEventListener('pointerover', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (b && b !== hovered) audio.play('ui_hover');
  hovered = b;
});
ui.addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.classList.contains('begin') || b.classList.contains('continue')) audio.play('ui_confirm');
  else if (b.classList.contains('tab')) audio.play('ui_switch');
  else if (b.classList.contains('hud-menu')) audio.play('ui_back');
  else audio.play('ui_click');
});
audio.preload('ui_hover', 'ui_click', 'ui_confirm', 'ui_switch', 'ui_back');

// Every view switch goes through a loading screen: build the view behind it, wait for its models,
// textures and sky to finish loading, compile its shaders, then fade in.
let busy = false;
async function enter(heading: string, make: () => void | Promise<void>) {
  if (busy) return;
  busy = true;
  loader.show(heading);
  await nextPaint();
  await make();
  await loader.idle();
  // a big sky photograph on a slow connection can outlast the idle wait; give it up to two minutes
  await Promise.race([app.ready(), new Promise((r) => setTimeout(r, 120_000))]);
  await app.prepare();
  await loader.hide();
  busy = false;
  Object.assign(window, { __ready: true });
}

function showMenu() {
  void enter('Waking the mountain', () => {
    document.body.dataset.view = 'menu';
    music.playlist(['music_baguira']);
    app.setView(createMenuView(startGame));
  });
}

function startGame(sel: Selection, session?: SessionStart) {
  saveSelection(sel);
  void enter(session ? `Entering Frostfall Village with ${session.members.length > 1 ? 'your party' : 'the online world'}` : 'Entering Frostfall Village', async () => {
    document.body.dataset.view = 'game';
    music.playlist(['music_sudo', 'music_boy'], 3.2);
    app.setView(createGameView(sel, showMenu, session));
  });
}

const devQuery = new URLSearchParams(location.search);
const devPlay = import.meta.env.DEV ? devQuery.get('play') : null;
// the graphics settings (or, on a first visit, a guess from the GPU) decide how the renderer is made
void initQuality().then(() => {
  app = createApp(document.getElementById('app')!);
  // ?companions=rhea,odo brings companions along on a dev start
  if (devPlay !== null) startGame({ speciesId: devPlay || 'lofi', skinId: 'original', companions: devQuery.get('companions')?.split(',').filter(Boolean) ?? [] });
  else showMenu();
});
