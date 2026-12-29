import { render } from 'solid-js/web'
import App from './App'
import { trackCoveredEdges } from './visibleArea'
import './styles.css'

trackCoveredEdges()  // before the editor listens for the same event, so it scrolls in the new layout
render(() => <App />, document.getElementById('root')!)
