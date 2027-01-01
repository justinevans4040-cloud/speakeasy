$ErrorActionPreference = 'Stop'

$addonToken = if ($env:STORE_ADDON_TOKEN) { $env:STORE_ADDON_TOKEN } else { 'unlock_full_version' }
$explicitId = $env:STORE_ADDON_ID

function Wait-WindowsRuntimeOperation($Operation, [Type]$ResultType) {
    $asTaskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object {
            $_.Name -eq 'AsTask' -and
            $_.IsGenericMethod -and
            $_.GetParameters().Count -eq 1
        } |
        Select-Object -First 1

    if (-not $asTaskMethod) {
        throw 'Windows Runtime task support is unavailable.'
    }

    $task = $asTaskMethod.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
    $task.GetAwaiter().GetResult()
}

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    [void][Windows.Services.Store.StoreContext, Windows.Services.Store, ContentType = WindowsRuntime]
    [void][Windows.Services.Store.StoreProductQueryResult, Windows.Services.Store, ContentType = WindowsRuntime]
    [void][Windows.Services.Store.StoreAppLicense, Windows.Services.Store, ContentType = WindowsRuntime]

    $context = [Windows.Services.Store.StoreContext]::GetDefault()
    if (-not $context) {
        throw 'Microsoft Store context is unavailable.'
    }

    $kinds = [string[]]@('Durable')
    $query = Wait-WindowsRuntimeOperation ($context.GetAssociatedStoreProductsAsync($kinds)) ([Windows.Services.Store.StoreProductQueryResult])
    $license = Wait-WindowsRuntimeOperation ($context.GetAppLicenseAsync()) ([Windows.Services.Store.StoreAppLicense])

    $products = @()
    foreach ($entry in $query.Products.GetEnumerator()) {
        $product = $entry.Value
        $products += [ordered]@{
            storeId        = $product.StoreId
            offerToken     = $product.InAppOfferToken
            title          = $product.Title
            formattedPrice = $product.Price.FormattedPrice
        }
    }

    $addOnLicenses = @()
    foreach ($entry in $license.AddOnLicenses.GetEnumerator()) {
        $l = $entry.Value
        $addOnLicenses += [ordered]@{
            skuStoreId = $l.SkuStoreId
            offerToken = $l.InAppOfferToken
            isActive   = $l.IsActive
        }
    }

    [ordered]@{
        packaged      = $true
        storeAvailable = $true
        products      = $products
        addOnLicenses = $addOnLicenses
        addonToken    = $addonToken
        explicitId    = $explicitId
    } | ConvertTo-Json -Compress -Depth 8
}
catch {
    [ordered]@{
        packaged       = $false
        storeAvailable = $false
        catalogError   = $_.Exception.Message
        products       = @()
        addOnLicenses  = @()
    } | ConvertTo-Json -Compress -Depth 6
}