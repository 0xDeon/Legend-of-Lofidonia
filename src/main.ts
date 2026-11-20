import './style.css';
import { createApp } from './engine/sceneManager';
import { createGameView } from './game/GameScene';
import { saveSelection } from './game/selection';
import { createPickerView } from './picker/PickerScene';

const app = createApp(document.getElementById('app')!);

app.setView(
  createPickerView((sel) => {
    saveSelection(sel);
    document.body.dataset.view = 'game';
    app.setView(createGameView(sel));
  }),
);
