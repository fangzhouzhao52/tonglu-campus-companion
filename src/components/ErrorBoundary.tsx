import { Component } from 'react';
import type { CSSProperties, ErrorInfo, ReactNode } from 'react';
import { clearTongluData } from '../lib/storage';

type Props = { children: ReactNode };
type State = { error: Error | null };

const pageStyle: CSSProperties = {
  minHeight: '100vh',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: 24,
  background: '#f6f5f1',
  color: '#232323',
  fontFamily: 'inherit',
};

const cardStyle: CSSProperties = {
  width: '100%',
  maxWidth: 520,
  background: '#ffffff',
  borderRadius: 18,
  padding: '28px 24px',
  boxShadow: '0 12px 40px rgba(0, 0, 0, 0.08)',
};

const primaryButtonStyle: CSSProperties = {
  border: 'none',
  borderRadius: 999,
  padding: '11px 20px',
  background: '#232323',
  color: '#ffffff',
  fontSize: 14,
  cursor: 'pointer',
};

const secondaryButtonStyle: CSSProperties = {
  border: '1px solid #d6d4cd',
  borderRadius: 999,
  padding: '11px 20px',
  background: 'transparent',
  color: '#232323',
  fontSize: 14,
  cursor: 'pointer',
};

export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[同路] 页面渲染异常', error, info.componentStack);
  }

  reload = () => {
    window.location.reload();
  };

  resetData = () => {
    clearTongluData();
    window.location.reload();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div style={pageStyle}>
        <div style={cardStyle}>
          <h1 style={{ fontSize: 21, margin: '0 0 10px' }}>页面出了点问题</h1>
          <p style={{ fontSize: 14, lineHeight: 1.7, color: '#5c5a55', margin: '0 0 20px' }}>
            这次同路的数据仍保存在本机浏览器里。可以先重新加载页面，如果仍然打不开，再清空本地原型数据重新开始。
          </p>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <button type="button" style={primaryButtonStyle} onClick={this.reload}>重新加载页面</button>
            <button type="button" style={secondaryButtonStyle} onClick={this.resetData}>清空本地原型数据</button>
          </div>
          <details style={{ marginTop: 20, fontSize: 13, color: '#6d6b66' }}>
            <summary style={{ cursor: 'pointer' }}>查看错误信息</summary>
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '8px 0 0' }}>{error.message || String(error)}</pre>
          </details>
        </div>
      </div>
    );
  }
}
