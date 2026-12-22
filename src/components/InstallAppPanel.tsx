/**
 * PWA 安装面板：下载离线包，或唤起浏览器原生安装框。
 * 从 App.tsx 抽出，useInstall 负责监听安装可用性与已安装状态。
 */
import { useEffect, useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { isStandalone, promptInstall } from '../pwa';

function useInstall() {
  const [available, setAvailable] = useState(false);
  const [installed, setInstalled] = useState(() => isStandalone());

  useEffect(() => {
    const handleAvailable = () => setAvailable(true);
    const handleInstalled = () => { setAvailable(false); setInstalled(true); };
    window.addEventListener('tonglu-install-available', handleAvailable);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('tonglu-install-available', handleAvailable);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  async function triggerInstall(onToast?: (m: string) => void) {
    if (!available) {
      onToast?.('请用浏览器菜单“安装应用/添加到主屏幕”；iPhone 与 iPad 请点“分享”后添加');
      return;
    }
    const outcome = await promptInstall();
    if (outcome === 'accepted') onToast?.('已安装，可从主屏幕打开同路');
    if (outcome === 'dismissed') onToast?.('已取消，之后仍可重试');
  }

  return { available, installed, triggerInstall };
}

export function InstallAppPanel({ onToast }: { onToast: (message: string) => void }) {
  const { available, installed, triggerInstall } = useInstall();

  return (
    <section className="me-install" aria-label="安装同路应用">
      <div>
        <span>INSTALL</span>
        <h2>{installed ? '同路已在这台设备上' : '把同路装到设备上'}</h2>
        <p>{installed ? '当前正以独立应用窗口运行。' : 'PWA 独立窗口 · 离线可用 · 609KB 离线包'}</p>
      </div>
      <div className="me-install-actions">
        <a className="button button-primary" href="/download/tonglu.zip" download="tonglu.zip">
          <Download size={17} />下载离线包 (.zip)
        </a>
        {!installed && (
          <button
            className="button button-dark"
            type="button"
            onClick={() => triggerInstall(onToast)}
            title={available ? '唤起浏览器原生安装框' : '部分浏览器需从菜单手动安装'}
          >
            <Plus size={17} />{available ? '直接安装应用' : '手动安装指引'}
          </button>
        )}
      </div>
      <small className="me-install-hint">
        电脑 / Android：Chrome / Edge 菜单选「安装应用」。iPhone / iPad：Safari 点「分享」→「添加到主屏幕」。
      </small>
    </section>
  );
}
