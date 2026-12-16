import { createRoot } from 'react-dom/client';
import { Owner } from './Support';
import { App } from './App';
import './styles.css';
const root = createRoot(document.getElementById('root')!);
function render() {
  root.render(location.hash === '#admin' ? <Owner /> : <App />);
}
window.addEventListener('hashchange', render);
render();
