const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { X509Certificate, randomUUID } = require("node:crypto");
function powershell(script, input) {
  return new Promise((resolve, reject) => {
    const wrapped = `[Console]::InputEncoding=[Text.UTF8Encoding]::new($false); [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); try { ${script} } catch { [Console]::Out.Write($_.Exception.Message); exit 1 }`;
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-WindowStyle",
        "Hidden",
        "-EncodedCommand",
        Buffer.from(wrapped, "utf16le").toString("base64"),
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    let output = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("Windows security operation timed out."));
    }, 60000);
    child.stdout.on("data", (data) => {
      output += data;
    });
    child.stdin.on("error", () => {});
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      code === 0
        ? resolve(output.trim())
        : reject(
            new Error(
              "Windows could not create or protect the local security files: " +
                output.slice(0, 500),
            ),
          );
    });
    child.stdin.end(JSON.stringify(input));
  });
}
async function protectFile(file) {
  await powershell(
    `$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd()|ConvertFrom-Json; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value; $allowed=@($sid,'S-1-5-18','S-1-5-32-544'); $rights=':F'; if([IO.Directory]::Exists($v.file)){$rights=':(OI)(CI)F'}; $argsList=@($v.file,'/inheritance:r','/grant:r',('*'+$sid+$rights),('*S-1-5-18'+$rights),('*S-1-5-32-544'+$rights)); $others=@((Get-Acl -LiteralPath $v.file).Access | Where-Object {!$_.IsInherited} | ForEach-Object {$_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value} | Where-Object {$_ -notin $allowed} | Select-Object -Unique);  & "$env:SystemRoot\\System32\\icacls.exe" @argsList | Out-Null; if($LASTEXITCODE -ne 0){throw 'Unable to restrict private file permissions.'}; foreach($id in $others){& "$env:SystemRoot\\System32\\icacls.exe" $v.file '/remove' ('*'+$id) | Out-Null; if($LASTEXITCODE -ne 0){throw 'Unable to remove unexpected private file access.'}}; $acl=Get-Acl -LiteralPath $v.file; if(!$acl.AreAccessRulesProtected){throw 'Private file still inherits permissions.'}; foreach($rule in $acl.Access){if($rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value -notin $allowed){throw 'Unexpected private file access.'}}`,
    { file },
  );
}
// Only public DER certificates leave this module. PFX passwords are supplied by
// the installation's Windows-user-encrypted settings, never command arguments.
const issueScript = `
$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd()|ConvertFrom-Json
$flags=[Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
if($v.kind -eq 'root') {
  $rsa=[Security.Cryptography.RSACng]::new(3072)
  $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=School LAN Root '+$v.id,$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($true,$true,0,$true))
  $usage=[Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyCertSign -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::CrlSign
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($usage,$true))
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509SubjectKeyIdentifierExtension]::new($req.PublicKey,$false))
  $cert=$req.CreateSelfSigned([DateTimeOffset]::UtcNow.AddMinutes(-5),[DateTimeOffset]::UtcNow.AddYears(10))
} else {
  $issuer=[Security.Cryptography.X509Certificates.X509Certificate2]::new($v.rootPfx,$v.password,$flags)
  $public=[Security.Cryptography.X509Certificates.X509Certificate2]::new($v.rootCer)
  if(!$issuer.HasPrivateKey -or $issuer.Thumbprint -ne $public.Thumbprint){throw 'Root key and certificate do not match.'}
  $rsa=[Security.Cryptography.RSACng]::new(3072)
  $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN='+$v.host,$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $san=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $ip=$null; if([Net.IPAddress]::TryParse($v.host,[ref]$ip)){$san.AddIpAddress($ip)}else{$san.AddDnsName($v.host)}
  $san.AddIpAddress([Net.IPAddress]::Parse($v.address)); $req.CertificateExtensions.Add($san.Build())
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($false,$false,0,$true))
  $usage=[Security.Cryptography.X509Certificates.X509KeyUsageFlags]::DigitalSignature -bor [Security.Cryptography.X509Certificates.X509KeyUsageFlags]::KeyEncipherment
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509KeyUsageExtension]::new($usage,$true))
  $oids=[Security.Cryptography.OidCollection]::new(); [void]$oids.Add([Security.Cryptography.Oid]::new('1.3.6.1.5.5.7.3.1'))
  $req.CertificateExtensions.Add([Security.Cryptography.X509Certificates.X509EnhancedKeyUsageExtension]::new($oids,$false))
  $serial=[byte[]]::new(16); $rng=[Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($serial); $serial[0]=$serial[0] -band 127; $serial[15]=$serial[15] -bor 1; $rng.Dispose()
  $end=[DateTimeOffset]::UtcNow.AddDays(365); if($end -gt $issuer.NotAfter.ToUniversalTime()){$end=[DateTimeOffset]$issuer.NotAfter.ToUniversalTime()}
  $publicLeaf=$req.Create($issuer,[DateTimeOffset]::UtcNow.AddMinutes(-5),$end,$serial)
  $cert=[Security.Cryptography.X509Certificates.RSACertificateExtensions]::CopyWithPrivateKey($publicLeaf,$rsa)
}
[IO.File]::WriteAllBytes($v.pfx,$cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Pfx,$v.password))
[IO.File]::WriteAllBytes($v.certificate,$cert.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert))
$cert.Dispose(); $rsa.Dispose()
`;
function safePath(root, target) {
  for (let p = target; ; p = path.dirname(p)) {
    if (fs.existsSync(p) && fs.lstatSync(p).isSymbolicLink())
      throw new Error(
        "Refusing redirected TLS files; existing identities retained.",
      );
    if (p === root) return;
    if (path.dirname(p) === p)
      throw new Error("TLS path outside installation.");
  }
}
async function createIdentity(folder, input) {
  // A directory rename publishes each complete pair atomically. Incomplete
  // attempts remain for diagnosis; an existing identity is never replaced.
  const pending = folder + ".pending-" + randomUUID();
  fs.mkdirSync(pending);
  await protectFile(pending);
  await powershell(issueScript, {
    ...input,
    pfx: path.join(pending, "private.pfx"),
    certificate: path.join(pending, "public.cer"),
  });
  fs.renameSync(pending, folder);
}
function validNow(cert) {
  return (
    Date.parse(cert.validFrom) <= Date.now() &&
    Date.parse(cert.validTo) > Date.now()
  );
}
function verifiedRoot(file) {
  const root = new X509Certificate(fs.readFileSync(file));
  if (
    !root.ca ||
    !root.verify(root.publicKey) ||
    root.subject !== root.issuer ||
    !validNow(root)
  )
    throw new Error(
      "Invalid or expired LAN root certificate. Retain the original security files.",
    );
  return root;
}
async function ensureTls(root, serverUrl, password, address) {
  const { validateAddress } = require("./network.cjs");
  address ||= await validateAddress({ mode: "server", serverUrl });
  const host = new URL(serverUrl).hostname;
  const folder = path.join(root, "tls", "pki-v1");
  safePath(root, folder);
  fs.mkdirSync(folder, { recursive: true });
  await protectFile(folder);
  const caFolder = path.join(folder, "root");
  const rootCertificate = path.join(caFolder, "public.cer");
  const rootPfx = path.join(caFolder, "private.pfx");
  safePath(root, rootPfx);
  safePath(root, rootCertificate);
  if (!fs.existsSync(caFolder)) {
    // Do not replace a missing CA when issued identities already exist.
    if (fs.readdirSync(folder).length)
      throw new Error(
        "LAN root is missing or issuance was interrupted. Retain TLS files and recover the original root.",
      );
    await createIdentity(caFolder, {
      kind: "root",
      id: randomUUID(),
      password,
    });
  }
  const ca = verifiedRoot(rootCertificate);
  // Include resolved IP in the identity name for hostname configurations.
  const leafFolder = path.join(
    folder,
    host.replaceAll(".", "_") + "-" + address.replaceAll(".", "_"),
  );
  const pfx = path.join(leafFolder, "private.pfx"),
    certificate = path.join(leafFolder, "public.cer");
  safePath(root, pfx);
  safePath(root, certificate);
  if (!fs.existsSync(leafFolder))
    await createIdentity(leafFolder, {
      kind: "server",
      host,
      address,
      password,
      rootPfx,
      rootCer: rootCertificate,
    });
  const cert = new X509Certificate(fs.readFileSync(certificate));
  if (
    cert.ca ||
    !validNow(cert) ||
    !cert.checkIssued(ca) ||
    !cert.verify(ca.publicKey) ||
    !cert.checkIP(address) ||
    !(require("node:net").isIP(host)
      ? cert.checkIP(host)
      : cert.checkHost(host)) ||
    !cert.keyUsage?.includes("1.3.6.1.5.5.7.3.1")
  )
    throw new Error(
      "Invalid, expired or mismatched LAN server certificate. Existing identities were retained.",
    );
  await protectFile(rootPfx);
  await protectFile(pfx);
  // Validate encrypted private/public pairs even when no new issuance is needed.
  await powershell(
    `$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd()|ConvertFrom-Json; foreach($pair in $v.pairs){$c=[Security.Cryptography.X509Certificates.X509Certificate2]::new($pair.pfx,$v.password,[Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet); $p=[Security.Cryptography.X509Certificates.X509Certificate2]::new($pair.cer); if(!$c.HasPrivateKey -or $c.Thumbprint -ne $p.Thumbprint){throw 'TLS private/public pair does not match.'}; $c.Dispose(); $p.Dispose()}`,
    {
      password,
      pairs: [
        { pfx: rootPfx, cer: rootCertificate },
        { pfx, cer: certificate },
      ],
    },
  );
  const result = {
    pfx: fs.readFileSync(pfx),
    passphrase: password,
    minVersion: "TLSv1.2",
    ca: ca.toString(),
    fingerprint: cert.fingerprint256.replaceAll(":", ""),
    certificate,
    rootCertificate,
    rootFingerprint: ca.fingerprint256.replaceAll(":", ""),
    expiresAt: new Date(cert.validTo).toISOString(),
  };
  require("node:tls").createSecureContext(result);
  return result;
}
function exportRootCertificate(source, destination, expectedFingerprint) {
  const cert = verifiedRoot(source);
  const fingerprint = cert.fingerprint256.replaceAll(":", "");
  if (fingerprint !== expectedFingerprint)
    throw new Error("Root certificate fingerprint changed; export refused.");
  // Never overwrite existing files, especially anything inside persistent data.
  const ios = destination.toLowerCase().endsWith(".mobileconfig");
  const profile = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>PayloadType</key><string>Configuration</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.bigischool.lan.${fingerprint.toLowerCase()}</string>
<key>PayloadUUID</key><string>${randomUUID()}</string>
<key>PayloadDisplayName</key><string>BigiSchool LAN Certificate</string>
<key>PayloadDescription</key><string>Trust only after comparing the root SHA-256 fingerprint with your school Main Server. This profile contains one public CA certificate.</string>
<key>PayloadRemovalDisallowed</key><false/>
<key>PayloadContent</key><array><dict>
<key>PayloadType</key><string>com.apple.security.root</string>
<key>PayloadVersion</key><integer>1</integer>
<key>PayloadIdentifier</key><string>local.bigischool.lan.root.${fingerprint.toLowerCase()}</string>
<key>PayloadUUID</key><string>${randomUUID()}</string>
<key>PayloadDisplayName</key><string>BigiSchool LAN Root</string>
<key>PayloadCertificateFileName</key><string>School-LAN-Root.cer</string>
<key>PayloadContent</key><data>${cert.raw.toString("base64")}</data>
</dict></array></dict></plist>`;
  fs.writeFileSync(destination, ios ? profile : cert.raw, { flag: "wx" });
  const bytes = fs.readFileSync(destination);
  const exported = new X509Certificate(
    ios
      ? Buffer.from(
          bytes.toString().match(/<data>([A-Za-z0-9+/=]+)<\/data>/)[1],
          "base64",
        )
      : bytes,
  );
  if (exported.fingerprint256 !== cert.fingerprint256)
    throw new Error("Root export verification failed.");
  return { path: destination, fingerprint };
}
module.exports = { ensureTls, protectFile, exportRootCertificate };
