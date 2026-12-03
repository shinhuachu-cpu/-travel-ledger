"""本機靜態伺服器（只送出程式檔，不處理任何資料）。

用法：
  python serve.py            # 只開在本機 http://localhost:8080
  python serve.py 9000       # 指定埠號
  python serve.py 8080 lan   # 開放區網（手機同 Wi-Fi 測試用；此時為 http，無法安裝 PWA）
"""
import http.server
import os
import sys

os.chdir(os.path.dirname(os.path.abspath(__file__)))
port = int(sys.argv[1]) if len(sys.argv) > 1 and sys.argv[1].isdigit() else 8080
host = '0.0.0.0' if 'lan' in sys.argv else '127.0.0.1'


class Handler(http.server.SimpleHTTPRequestHandler):
    # Windows 登錄檔有時會把 .js 回報成 text/plain，導致 ES module 載入失敗，這裡強制指定
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        '.js': 'text/javascript',
        '.webmanifest': 'application/manifest+json',
    }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


if __name__ == '__main__':
    with http.server.ThreadingHTTPServer((host, port), Handler) as srv:
        print(f'旅帳本機版：http://localhost:{port}  （Ctrl+C 結束）')
        srv.serve_forever()
