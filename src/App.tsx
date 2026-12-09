/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { ErrorBoundary } from './components/ErrorBoundary';
import { WorkspaceShell } from './components/WorkspaceShell';
import { AppProvider } from './context/AppContext';

export default function App() {
  return (
    <ErrorBoundary>
      <AppProvider>
        <WorkspaceShell />
      </AppProvider>
    </ErrorBoundary>
  );
}
