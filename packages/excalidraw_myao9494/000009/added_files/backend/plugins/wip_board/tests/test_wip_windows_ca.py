"""
Windows の証明書ストアを requests 用の PEM にまとめる処理（backend/plugins/wip_board/windows_ca.py）のテスト。
ssl.enum_certificates は Windows にしか無いので、同じ形の値を返す偽物で試す。
"""
import base64
import ssl

from backend.plugins.wip_board import windows_ca

# テスト用の自己署名の CA（CN=Test Internal CA。テストのためだけに作ったもの）
TEST_CA_DER = base64.b64decode("""
MIIC+DCCAeCgAwIBAgIUULwpPlFroYyh9WGm2f5tw+OzaPcwDQYJKoZIhvcNAQELBQAwGzEZMBcG
A1UEAwwQVGVzdCBJbnRlcm5hbCBDQTAgFw0yNjEyMDgxMDM1MTZaGA8yMTI2MTExNDEwMzUxNlow
GzEZMBcGA1UEAwwQVGVzdCBJbnRlcm5hbCBDQTCCASIwDQYJKoZIhvcNAQEBBQADggEPADCCAQoC
ggEBANCpFKSJ5WU0pgz//q/BcSCtRX5vrwlT/iscAiuYCt5016jmivsIFVhF3nwoRP2GN7jzQdeW
dUvX7mysWZVJQNjF93OmutoeqQ6v7HmhKvvQkspMOyZloqA/cu19o0DxO90rKahd6BcsUSQpfGOR
oBthQ129NQAIqw+cYWa4LLCjgtSnuWLWsD0aFpGTZjQi76YneFoWTkxMKfYxxm0oWYVU+pQ6ph6/
JQ/cVuJ3KJV+XsP2K3u2DXo7MOtbXIWEmPuqtVuzAOpN88bkWWoL8R47Bx4U8Kq31ezUX3CTD9lW
uY8mtHKp8jMWn6DONWWPIc+w+0KxZxGU3U9L1e4mksECAwEAAaMyMDAwHQYDVR0OBBYEFDOxMMdN
BtZKSHl68CQBdFlkzQZnMA8GA1UdEwEB/wQFMAMBAf8wDQYJKoZIhvcNAQELBQADggEBAGcUy0WJ
wUNpSSXtvd5+r5jm2/O+L0tvQ4Wj8T3Zp0boDLnDHWf//SF78Ju7N02Ay+O0NMvBOAYgm6r29ocp
sp/vUj2+Utq/p0oi95bFyTBXBMty/IblyTPsXl+zLvx+7U36u2NLGOjDMfbD+Tml31r2Hre83FR1
d56UIBlrVmlpiPigNtT6soMut696UjIFUafT/kVql12DMfzvSQ5pfBPincvnprnW2gAJwYxTvZ/c
Btr+Ui/3cF1wtlON5T2ziJA3XhL3A5uRnegg2DXxVyvBIvHF5mbzVNNzHudHyfXjbt3jtZtCDIuI
4RTDQeOnCP3g/MTJVvMYzXZs/AdlHe8=
""")


def fake_enum(store):
    if store == "ROOT":
        return [
            (TEST_CA_DER, "x509_asn", True),  # どの用途にも使える → 入れる
            (b"broken", "x509_asn", True),  # 読めない → 飛ばす
        ]
    return [
        (TEST_CA_DER, "x509_asn", {windows_ca.SERVER_AUTH_OID}),  # 重複 → 1 回だけ
        (TEST_CA_DER + b"", "pkcs_7_asn", True),  # 証明書でない形式 → 飛ばす
    ]


def client_auth_only(store):
    return [(TEST_CA_DER, "x509_asn", {"1.3.6.1.5.5.7.3.2"})]  # クライアント認証だけ → 入れない


def test_store_pems_takes_server_auth_certs_once():
    pems = windows_ca.store_pems(fake_enum)
    assert pems == [ssl.DER_cert_to_PEM_cert(TEST_CA_DER)]
    assert windows_ca.store_pems(client_auth_only) == []


def test_not_windows_means_no_bundle(monkeypatch, tmp_path):
    monkeypatch.delattr(ssl, "enum_certificates", raising=False)
    assert windows_ca.store_pems() == []
    assert windows_ca.build_bundle("t", tmp_path) is None


def test_bundle_has_certifi_and_store_and_loads(tmp_path):
    path = windows_ca.build_bundle("wip-redmine", tmp_path, enum=fake_enum)
    text = open(path, encoding="utf-8").read()
    assert ssl.DER_cert_to_PEM_cert(TEST_CA_DER) in text
    assert text.count("BEGIN CERTIFICATE") > 1  # certifi の証明書も入っている
    ssl.create_default_context(cafile=path)  # requests（urllib3）と同じく読み込める
    # 同じ中身なら同じファイル（作り直さない）
    assert windows_ca.build_bundle("wip-redmine", tmp_path, enum=fake_enum) == path
    assert len(list(tmp_path.iterdir())) == 1
