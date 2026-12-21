import { Component, type ErrorInfo, type ReactNode } from 'react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Ops Workbench render error', error, info);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fatal-error">
          <div className="fatal-error-card">
            <div className="eyebrow">OPS WORKBENCH</div>
            <h1>页面加载出现了问题</h1>
            <p>{this.state.error.message || '未知错误'}</p>
            <div className="fatal-error-actions">
              <button className="btn primary" onClick={() => window.location.reload()}>重新加载</button>
              <button className="btn" onClick={() => this.setState({ error: null })}>尝试恢复</button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
