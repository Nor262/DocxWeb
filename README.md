# Hướng dẫn Kỹ thuật: Tích hợp Soạn thảo Word Trực tuyến (DMS Portal)

Dự án này là bản Demo tích hợp soạn thảo tệp Word (`.docx`) trực tuyến dành cho các hệ thống Quản lý văn bản (DMS Portal). Dự án sử dụng hệ thống lưu trữ tệp vật lý trực tiếp trên máy chủ dưới thư mục `documents/` (lưu trữ tệp `.docx` gốc) kết hợp với cơ sở dữ liệu SQLite `dms.db` để quản lý siêu dữ liệu (metadata) nhằm đảm bảo sự độc lập và dễ dàng kiểm tra dữ liệu file.

---

## 🚀 Hướng dẫn Cài đặt & Khởi chạy từng Demo

### 📌 Phần chuẩn bị chung (Bắt buộc)
1. Cài đặt các thư viện Node.js cần thiết:
   ```bash
   npm install
   ```
2. Khởi chạy máy chủ DMS cục bộ:
   ```bash
   npm run dev
   ```
3. Truy cập trang Dashboard tại: [http://localhost:3000](http://localhost:3000) (CSDL SQLite `dms.db` sẽ được tự động khởi tạo trống. Bạn có thể sử dụng nút **Tải lên tệp .docx** ở góc trên bên phải để tự tải lên các tài liệu Word cá nhân).

---

### 1. Hướng dẫn chạy Demo 1: MS Word (Word Online thực tế)
Do máy chủ đám mây của Microsoft cần truy cập ngược về máy của bạn qua Internet bảo mật để đọc/ghi file, bạn cần tạo một cổng HTTPS công khai.
- **Lưu ý quan trọng**: Để tích hợp và sử dụng dịch vụ đám mây Microsoft Word Online, doanh nghiệp **bắt buộc phải đăng ký tham gia chương trình đối tác CSPP (Microsoft Cloud Storage Partner Program)**.
- **Yêu cầu cài đặt thêm**: Máy tính có cài đặt trình kết nối SSH.
- **Cách chạy**:
  1. Mở Terminal mới và chạy lệnh tạo đường hầm HTTPS miễn phí:
     ```bash
     ssh -R 80:localhost:3000 nokey@localhost.run
     ```
  2. Sao chép địa chỉ HTTPS công khai được hiển thị ở kết quả Terminal (ví dụ: `https://xxxx.lhr.life`).
  3. Truy cập địa chỉ HTTPS này trên trình duyệt của bạn để vào Dashboard.
  4. Bấm vào nút **MS Word** (màu xanh dương) để nhúng và soạn thảo trực tiếp trên ứng dụng Microsoft Word Online chính thức.

### 2. Hướng dẫn chạy Demo 2: ONLYOFFICE
Dành cho việc tự lưu trữ máy chủ soạn thảo riêng chạy độc lập trong mạng LAN.
- **Yêu cầu cài đặt thêm**: Máy tính đã cài đặt và khởi chạy **Docker Desktop**.
- **Cách chạy**:
  1. Khởi chạy ONLYOFFICE Document Server bằng Docker (thiết lập `-e JWT_ENABLED=false` để tắt xác thực bảo mật JWT và `-e ALLOW_PRIVATE_IP_ADDRESS=true` để cho phép truy cập IP LAN nội bộ):
     ```bash
     docker run -i -t -d -p 8080:80 -e JWT_ENABLED=false -e ALLOW_PRIVATE_IP_ADDRESS=true --restart=always onlyoffice/documentserver
     ```
  2. Đợi khoảng 30 giây và kiểm tra xem máy chủ Document Server đã sẵn sàng chưa bằng cách truy cập: [http://localhost:8080](http://localhost:8080).
  3. Mở Dashboard [http://localhost:3000](http://localhost:3000), click nút **ONLYOFFICE** (màu cam) để bắt đầu biên tập tài liệu và lưu trực tiếp về máy chủ DMS.

---

## 🛠 Đặc tả các Phương án biên tập Word

### 1. Phương án 1: Tích hợp Microsoft Word Online (MS Word)
Tích hợp ứng dụng Microsoft Word Online thực tế vào hệ thống thông qua giao thức **WOPI (Web Application Open Platform Interface)** bằng cách nhúng Iframe của Office Online Cloud.

- **Bản quyền & Điều kiện tích hợp**:
  - **Môi trường Cloud (Microsoft Word Online)**: **BẮT BUỘC** phải đăng ký tham gia chương trình **Microsoft Cloud Storage Partner Program (CSPP)** thì mới có thể sử dụng được dịch vụ đám mây này của Microsoft. Sau khi được phê duyệt, Microsoft mới cấp quyền và đưa địa chỉ WOPI Host của bạn vào danh sách trắng (allowlist) để nhúng iframe soạn thảo trực tuyến.
  - **Môi trường On-Premise (Office Online Server - OOS)**: Nếu triển khai mạng nội bộ (Offline/LAN) không qua đám mây của Microsoft, doanh nghiệp cần tự cài đặt và vận hành máy chủ **Office Online Server (OOS)** chạy trên Windows Server, yêu cầu mua giấy phép bản quyền tương ứng từ Microsoft (Volume Licensing).

#### Sơ đồ Luồng dữ liệu WOPI Protocol:

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng
    participant Portal as Web Portal (DMS)
    participant MS as MS Word Online (Office Online Server)
    participant Host as WOPI Host (Server của bạn)
    participant DB as Cơ sở dữ liệu (dms.db)

    User->>Portal: Nhấp nút "MS Word"
    Portal->>User: Hiển thị <iframe> nhúng MS Word Online URL<br/>(truyền tham số WOPISrc và access_token)
    
    rect rgb(16, 124, 65, 0.1)
        Note over MS, Host: Khởi động phiên soạn thảo
        MS->>Host: GET /wopi/files/:id?access_token=... (CheckFileInfo)
        Host->>DB: Truy vấn metadata (tên file) từ DB
        DB-->>Host: Trả về metadata
        Host->>Host: Đọc kích thước file vật lý trên đĩa
        Host-->>MS: HTTP 200 OK (JSON CheckFileInfo)
        
        MS->>Host: GET /wopi/files/:id/contents?access_token=... (GetFile)
        Host->>Host: Đọc tệp tin vật lý documents/:id.docx từ ổ cứng
        Host-->>MS: HTTP 200 OK (Stream File Binary)
    end
    
    MS->>User: Hiển thị văn bản Word của Microsoft Word Online
    
    rect rgb(239, 68, 68, 0.1)
        Note over MS, Host: Khi người dùng gõ văn bản (Auto-save) hoặc bấm Lưu
        MS->>Host: POST /wopi/files/:id/contents?access_token=... (PutFile)<br/>Headers [X-WOPI-Override: PUT]<br/>Body [Dữ liệu file .docx nhị phân mới]
        Host->>Host: Ghi đè tệp tin vật lý documents/:id.docx
        Host->>DB: UPDATE size_kb = ?, updated_at = ...
        DB-->>Host: Xác nhận cập nhật thành công
        Host-->>MS: HTTP 200 OK (Xác nhận đã lưu)
    end
```

#### Chi tiết Đặc tả API WOPI trên Server:
- **CheckFileInfo (`GET /wopi/files/:id`)**: Trả về siêu dữ liệu tệp tin.
  - *Response mẫu*:
    ```json
    {
      "BaseFileName": "Báo cáo doanh thu Q1 - Năm 2026.docx",
      "OwnerId": "admin",
      "Size": 9032,
      "UserId": "admin",
      "UserFriendlyName": "Administrator",
      "ReadOnly": false,
      "SupportsUpdate": true,
      "UserCanWrite": true,
      "SupportsLocks": false
    }
    ```
- **GetFile (`GET /wopi/files/:id/contents`)**: Trả về luồng byte nhị phân trực tiếp (`application/octet-stream`) của file `.docx` đọc từ thư mục `documents/`.
- **PutFile (`POST /wopi/files/:id/contents`)**: Nhận trực tiếp luồng nhị phân từ request body và ghi đè vào tệp `.docx` vật lý trên ổ cứng.

---

### 2. Phương án 2: Tích hợp ONLYOFFICE Document Server
ONLYOFFICE là giải pháp tối ưu cho doanh nghiệp muốn có trình soạn thảo Word đầy đủ tính năng tương đương Word Online nhưng chạy hoàn toàn **cục bộ (On-Premise)** trong mạng nội bộ mà không cần kết nối internet hay mở cổng mạng.

#### Sơ đồ Luồng lưu tài liệu của ONLYOFFICE:

```mermaid
sequenceDiagram
    autonumber
    actor User as Người dùng
    participant Editor as ONLYOFFICE SDK (Client)
    participant OODS as Document Server (Docker)
    participant Server as DMS Server (Node.js)
    participant DB as SQLite (dms.db)

    User->>Editor: Mở văn bản sửa đổi và gõ nội dung
    User->>Editor: Đóng trình biên tập (hoặc kích hoạt Force Save)
    Note over Editor, OODS: Lưu thay đổi về Document Server
    OODS-->>Server: POST /api/onlyoffice/callback?id=1 (JSON body: status: 2, url: "http://...")
    Note over Server: Trạng thái 2 = Sẵn sàng để lưu
    Server->>OODS: GET http://... (Tải file docx mới)
    OODS-->>Server: Trả về file .docx nhị phân
    Server->>Server: Ghi đè tệp tin vật lý documents/:id.docx
    Server->>DB: UPDATE size_kb = ?, updated_at = ...
    Server-->>OODS: Trả về JSON { error: 0 } (Xác nhận lưu thành công)
```

#### Đặc tả API Callback của ONLYOFFICE:
- **Điểm cuối**: `POST /api/onlyoffice/callback?id=:id`
- **Mẫu JSON payload nhận được**:
  ```json
  {
    "key": "doc-key-1-1779516371984",
    "status": 2,
    "url": "http://onlyoffice-server/cache/files/edited_file.docx",
    "users": ["admin-1"]
  }
  ```
- **Các giá trị status quan trọng**:
  - `status: 1`: Đang chỉnh sửa (Server phản hồi `{ error: 0 }`).
  - `status: 2`: Tài liệu sẵn sàng lưu. Server cần tải tệp từ trường `url` và ghi đè vào tệp `.docx` vật lý trên ổ cứng.
  - `status: 4`: Đóng trình chỉnh sửa mà không có thay đổi nào.

---

## 📁 Cấu trúc cơ sở dữ liệu (`dms.db`) và thư mục tệp tin

### 1. Cơ sở dữ liệu SQLite (`dms.db`)
SQLite chỉ lưu trữ thông tin siêu dữ liệu (metadata) của tài liệu:
```sql
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  size_kb REAL,               -- Kích thước tệp (KB)
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### 2. Thư mục tệp tin vật lý (`documents/`)
Toàn bộ nội dung tệp tin được lưu trực tiếp trên ổ đĩa máy chủ trong thư mục `documents/`:
- `documents/<id>.docx`: File Word nhị phân tiêu chuẩn được sửa bởi các trình soạn thảo (MS Word, ONLYOFFICE).

---

## 🛠 Xử lý sự cố (Troubleshooting)

### 1. Lỗi ONLYOFFICE báo "Tải tài liệu thất bại" (Download failed)
- **Nguyên nhân**: Docker ONLYOFFICE chạy trong môi trường mạng ảo cách biệt nên không thể phân giải hoặc kết nối đến địa chỉ `localhost` của máy chủ (do `localhost` trong container trỏ về chính container đó).
- **Giải pháp**: Bạn cần truy cập trang Dashboard của hệ thống qua một địa chỉ IP hoặc tên miền mà container Docker có thể định tuyến được:
  - **Cách 1 (Khuyên dùng)**: Truy cập Dashboard bằng đường dẫn đường hầm công khai HTTPS được tạo ở Bước 3 (ví dụ: `https://xxxx.lhr.life`). Lúc này máy chủ ONLYOFFICE sẽ tải file qua môi trường Internet công khai thành công.
  - **Cách 2**: Sử dụng địa chỉ IP nội bộ (LAN IP) của máy bạn để truy cập Dashboard (ví dụ: `http://192.168.1.15:3000` thay vì `http://localhost:3000`). Trình duyệt và container ONLYOFFICE sẽ giao tiếp thông qua địa chỉ IP LAN này.

### 2. Lỗi Microsoft Word Online báo "Invalid BaseDocQuerySignature"
- **Nguyên nhân**: Lỗi bảo mật chữ ký số của Microsoft Office Online khi thử nghiệm nhúng URL đám mây công cộng mà không khai báo đăng ký đại lý.
- **Giải pháp**: Khi chạy sản phẩm thực tế, doanh nghiệp sử dụng máy chủ Office Online Server (OOS) nội bộ để cấu hình riêng hoặc đăng ký CSPP để sử dụng máy chủ đám mây của Microsoft.
