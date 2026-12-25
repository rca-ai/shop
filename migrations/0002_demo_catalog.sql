INSERT OR IGNORE INTO categories (id, name_i18n_json, slug, sort_order, is_active) VALUES
('cat-fashion','{"ko":"패션","en":"Fashion","th":"แฟชั่น","vi":"Thời trang","zh":"时尚"}','fashion',1,1),
('cat-beauty','{"ko":"뷰티","en":"Beauty","th":"ความงาม","vi":"Làm đẹp","zh":"美妆"}','beauty',2,1),
('cat-lifestyle','{"ko":"라이프스타일","en":"Lifestyle","th":"ไลฟ์สไตล์","vi":"Phong cách sống","zh":"生活方式"}','lifestyle',3,1),
('cat-accessories','{"ko":"액세서리","en":"Accessories","th":"เครื่องประดับ","vi":"Phụ kiện","zh":"配饰"}','accessories',4,1);

INSERT OR IGNORE INTO products
(id, category_id, name_i18n_json, slug, summary_i18n_json, description_html, supplier_price_cny, sale_price_cny, discount_price_cny, show_supplier_price, show_sale_price, show_discount_price, stock_mode, is_featured, is_active, sales_count, likes_count)
VALUES
('demo-tote','cat-accessories','{"ko":"데일리 레더 토트백","en":"Everyday Leather Tote","th":"กระเป๋าหนังโท้ท","vi":"Túi tote da hằng ngày","zh":"日常皮革托特包"}','everyday-leather-tote','{"ko":"매일 들기 좋은 클래식 디자인","en":"A timeless everyday carry","th":"ดีไซน์คลาสสิกสำหรับทุกวัน","vi":"Thiết kế cổ điển dùng hằng ngày","zh":"经典百搭日常款"}','<p>A versatile everyday tote.</p>',92,180,150,0,1,1,'tracked',1,1,128,128),
('demo-ceramic','cat-lifestyle','{"ko":"미니멀 세라믹 세트","en":"Minimal Ceramic Set","th":"ชุดเซรามิกมินิมอล","vi":"Bộ gốm tối giản","zh":"极简陶瓷套装"}','minimal-ceramic-set','{"ko":"공간에 차분함을 더하는 세트","en":"A calm addition to your space","th":"เพิ่มความเรียบง่ายให้พื้นที่ของคุณ","vi":"Điểm nhấn tinh tế cho không gian","zh":"为居室增添宁静感"}','<p>Minimal ceramic homeware set.</p>',48,88,NULL,0,1,0,'tracked',1,1,91,91),
('demo-watch','cat-accessories','{"ko":"클래식 타임피스","en":"Classic Timepiece","th":"นาฬิกาคลาสสิก","vi":"Đồng hồ cổ điển","zh":"经典腕表"}','classic-timepiece','{"ko":"절제된 디자인의 시계","en":"A refined, understated watch","th":"นาฬิกาดีไซน์เรียบหรู","vi":"Đồng hồ thiết kế tinh tế","zh":"简约精致腕表"}','<p>A refined everyday timepiece.</p>',145,250,220,0,1,1,'tracked',1,1,203,203),
('demo-sneakers','cat-fashion','{"ko":"데일리 스니커즈","en":"Daily Essential Sneakers","th":"รองเท้าผ้าใบใส่ทุกวัน","vi":"Giày sneaker hằng ngày","zh":"日常休闲运动鞋"}','daily-essential-sneakers','{"ko":"편안한 데일리 스타일","en":"Comfort for every day","th":"สวมใส่สบายทุกวัน","vi":"Thoải mái cho mỗi ngày","zh":"舒适日常风格"}','<p>Comfortable everyday sneakers.</p>',125,198,NULL,0,1,0,'tracked',1,1,77,77),
('demo-knit','cat-fashion','{"ko":"소프트 니트 레이어","en":"Soft Knit Layers","th":"เสื้อถักเนื้อนุ่ม","vi":"Áo len mềm","zh":"柔软针织衫"}','soft-knit-layers','{"ko":"부드러운 소재의 레이어링 아이템","en":"Soft layers for changing days","th":"เลเยอร์เนื้อนุ่ม","vi":"Lớp áo mềm mại","zh":"柔软叠穿单品"}','<p>Soft knit layers.</p>',78,158,128,0,1,1,'tracked',0,1,154,154),
('demo-skincare','cat-beauty','{"ko":"모던 스킨케어 리추얼","en":"Modern Skincare Ritual","th":"สกินแคร์โมเดิร์น","vi":"Chăm sóc da hiện đại","zh":"现代护肤套装"}','modern-skincare-ritual','{"ko":"매일의 간단한 스킨케어","en":"A simple daily skincare ritual","th":"กิจวัตรดูแลผิวประจำวัน","vi":"Chu trình chăm sóc da đơn giản","zh":"简约日常护肤"}','<p>Daily skincare essentials.</p>',52,96,NULL,0,1,0,'tracked',0,1,65,65),
('demo-sunglasses','cat-accessories','{"ko":"스컬프처 선글라스","en":"Sculptural Sunglasses","th":"แว่นกันแดดดีไซน์","vi":"Kính mát thiết kế","zh":"造型太阳镜"}','sculptural-sunglasses','{"ko":"스타일을 완성하는 포인트","en":"The finishing touch","th":"เติมเต็มสไตล์ของคุณ","vi":"Điểm nhấn hoàn thiện phong cách","zh":"造型点睛之选"}','<p>Modern statement sunglasses.</p>',36,75,NULL,0,1,0,'tracked',0,1,110,110),
('demo-fragrance','cat-lifestyle','{"ko":"위켄드 홈 프래그런스","en":"Weekend Home Fragrance","th":"น้ำหอมสำหรับบ้าน","vi":"Hương thơm cho nhà","zh":"周末家居香氛"}','weekend-home-fragrance','{"ko":"공간을 채우는 은은한 향","en":"A gentle scent for your space","th":"กลิ่นหอมอ่อนโยนในบ้าน","vi":"Hương thơm dịu nhẹ cho không gian","zh":"为家居空间增添淡雅香气"}','<p>Soft home fragrance.</p>',28,72,62,0,1,1,'tracked',0,1,49,49);

INSERT OR IGNORE INTO product_images (id,product_id,image_url,alt_i18n_json,sort_order,is_primary) VALUES
('img-tote','demo-tote','https://images.unsplash.com/photo-1584917865442-de89df76afd3?w=900&auto=format&fit=crop&q=85','{"en":"Leather tote bag"}',0,1),
('img-ceramic','demo-ceramic','https://images.unsplash.com/photo-1578749556568-bc2c40e68b61?w=900&auto=format&fit=crop&q=85','{"en":"Ceramic set"}',0,1),
('img-watch','demo-watch','https://images.unsplash.com/photo-1524592094714-0f0654e20314?w=900&auto=format&fit=crop&q=85','{"en":"Classic watch"}',0,1),
('img-sneakers','demo-sneakers','https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=900&auto=format&fit=crop&q=85','{"en":"Sneakers"}',0,1),
('img-knit','demo-knit','https://images.unsplash.com/photo-1576566588028-4147f3842f27?w=900&auto=format&fit=crop&q=85','{"en":"Knitwear"}',0,1),
('img-skincare','demo-skincare','https://images.unsplash.com/photo-1608248543803-ba4f8c70ae0b?w=900&auto=format&fit=crop&q=85','{"en":"Skincare"}',0,1),
('img-sunglasses','demo-sunglasses','https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=900&auto=format&fit=crop&q=85','{"en":"Sunglasses"}',0,1),
('img-fragrance','demo-fragrance','https://images.unsplash.com/photo-1603006905003-be475563bc59?w=900&auto=format&fit=crop&q=85','{"en":"Home fragrance"}',0,1);

INSERT OR IGNORE INTO exchange_rates (id,base_currency,quote_currency,rate,source,effective_at) VALUES
('demo-cny-krw','CNY','KRW',200,'demo','2026-12-25T00:00:00Z'),
('demo-cny-usd','CNY','USD',0.14,'demo','2026-12-25T00:00:00Z'),
('demo-cny-thb','CNY','THB',5,'demo','2026-12-25T00:00:00Z'),
('demo-cny-vnd','CNY','VND',3600,'demo','2026-12-25T00:00:00Z');
