import { mount } from 'svelte';
import './panel.css';
import SidePanelApp from './SidePanelApp.svelte';

mount(SidePanelApp, {
  target: document.getElementById('app')!,
});
