import './style.css';
import { createApp } from './engine/sceneManager';
import { createGameView } from './game/GameScene';
import { saveSelection } from './game/selection';
import { createMenuView } from './menu/MenuScene';
import type { Selection } from './data/types';

const app = createApp(document.getElementById('app')!);

function showMenu() {
  document.body.dataset.view = 'menu';
  app.setView(createMenuView(startGame));
}

function startGame(sel: Selection) {
  saveSelection(sel);
  document.body.dataset.view = 'game';
  app.setView(createGameView(sel, showMenu));
}

showMenu();
