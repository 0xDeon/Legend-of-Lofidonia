import './style.css';
import { audio, music } from './engine/audio';
import { createApp } from './engine/sceneManager';
import { createGameView } from './game/GameScene';
import { saveSelection } from './game/selection';
import { createMenuView } from './menu/MenuScene';
import type { Selection } from './data/types';

const app = createApp(document.getElementById('app')!);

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

function showMenu() {
  document.body.dataset.view = 'menu';
  music.playlist(['music_baguira']);
  app.setView(createMenuView(startGame));
}

function startGame(sel: Selection) {
  saveSelection(sel);
  document.body.dataset.view = 'game';
  music.playlist(['music_sudo', 'music_boy'], 3.2);
  app.setView(createGameView(sel, showMenu));
}

showMenu();
