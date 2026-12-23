import '@fontsource-variable/bricolage-grotesque/standard.css';
import { mount } from 'svelte';
import './app.css';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('The page has no #app element');
mount(App, { target });
