# 旅帳（本機版）

行程、外幣記帳、預算、旅伴分攤。**資料只存在你的裝置（瀏覽器 IndexedDB）**，程式沒有任何後端、帳號、統計碼或外部請求。

## 本機執行（Windows）

需要 Python 3。雙擊 `serve.bat`，或在此資料夾執行：

```
py serve.py            # http://localhost:8080
```

`localhost` 屬於安全環境，所以 Service Worker（離線）與 PWA 安裝都可以測試。

## 手機使用

PWA 要在 **HTTPS** 下才能安裝與離線。三種做法，資料都只會留在手機：

| 方式 | 做法 |
|---|---|
| A. 靜態託管（推薦） | 把整個資料夾放到 Cloudflare Pages / GitHub Pages / Netlify。伺服器只放程式檔，沒有你的資料。手機開網址 → 加到主畫面 |
| B. 內網 + Tailscale | 電腦跑 `py serve.py`，用 Tailscale Serve 提供 HTTPS（指令依版本而異，請看官方文件），手機經 tailnet 開啟 |
| C. 區網測試 | `py serve.py 8080 lan`，手機同 Wi-Fi 開 `http://電腦IP:8080`。只能當一般網頁用，**無法安裝／離線**，且每台裝置的資料各自獨立 |

加到主畫面：
- iPhone：Safari → 分享 → 加入主畫面
- Android：Chrome → 選單 → 安裝應用程式

## 資料與備份

- 首頁「匯出全部備份」會產生 JSON（含收據照片）；「匯入備份」以 id 合併，相同 id 會被覆蓋。
- **換手機、或與旅伴交換資料，都靠匯出／匯入 JSON。** 目前沒有即時多人同步。
- iOS 的 Safari 一般分頁在長時間未使用後，網站資料可能被系統清除；加到主畫面後風險較低，但仍建議出發前、回國後各備份一次。
- 備份在手機上會走系統分享選單（可存到「檔案」或傳給自己）。

## 更新程式

Service Worker 會快取程式檔。改過程式後，把 `sw.js` 的 `CACHE` 版本號 +1，裝置重新開啟兩次即會套用新版。

## 分帳規則

- 每筆支出：付款人先墊，依勾選的參與者與比例分攤，金額以「分」為單位並用最大餘數法分配，總和一定吻合。
- 結算：算出每人淨額，用貪婪配對得到最多 n-1 筆轉帳；「標記已轉帳」會記錄並從淨額扣除，可撤銷。
- 匯率手動輸入（1 外幣 = ? 主要幣別），每筆保留記帳當下的匯率。

## 檔案

```
index.html  style.css  app.js     介面
logic.js                           分帳／統計／CSV（純函式）
db.js                              IndexedDB 與備份
sw.js  manifest.webmanifest  icons/  PWA
serve.py  serve.bat                本機伺服器
```
