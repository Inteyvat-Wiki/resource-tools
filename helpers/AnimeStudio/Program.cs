// Copyright (c) 2026 Inteyvat-Wiki, MIT. No AnimeStudio code or assemblies are bundled.
using System.Collections;
using System.Globalization;
using System.Reflection;
using System.Runtime.Loader;
using System.Security.Cryptography;
using System.Text.Json;

try
{
    using var document = JsonDocument.Parse(Console.In.ReadToEnd());
    var request = document.RootElement;
    var mode = request.GetProperty("mode").GetString();
    if (mode == "probe") { Console.WriteLine("{\"bridge\":1}"); return 0; }
    var studio = Path.GetFullPath(request.GetProperty("studio").GetString()!);
    var bin = Path.Combine(studio, "bin");
    // Resolve external managed and native dependencies only from the selected installation.
    AssemblyLoadContext.Default.Resolving += (_, name) =>
    {
        var file = Path.Combine(bin, name.Name + ".dll");
        return File.Exists(file) ? AssemblyLoadContext.Default.LoadFromAssemblyPath(file) : null;
    };
    AssemblyLoadContext.Default.ResolvingUnmanagedDll += (_, name) =>
    {
        foreach (var candidate in new[] { name, name + ".dll", "lib" + name + ".so", "lib" + name + ".dylib" })
        {
            var file = Path.Combine(bin, Path.GetFileName(candidate));
            if (File.Exists(file) && System.Runtime.InteropServices.NativeLibrary.TryLoad(file, out var handle)) return handle;
        }
        return IntPtr.Zero;
    };
    var assembly = AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.Combine(bin, "AnimeStudio.dll"));
    Type TypeOf(string name) => assembly.GetType("AnimeStudio." + name, throwOnError: true)!;
    var output = Path.GetFullPath(request.GetProperty("output").GetString()!);
    if (mode == "map")
    {
        var map = Path.GetFullPath(request.GetProperty("map").GetString()!);
        var hash = FileHash(map);
        var resourceMap = TypeOf("ResourceMap");
        if (Convert.ToInt32(Call(resourceMap, "FromFile", map)) != 1) throw new InvalidDataException("Asset map load failed");
        var allowed = request.GetProperty("types").EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal);
        var names = request.TryGetProperty("names", out var requestedNames)
            ? requestedNames.EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal) : null;
        var pathIDs = request.TryGetProperty("pathIDs", out var requestedIDs)
            ? requestedIDs.EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal) : null;
        var containers = request.TryGetProperty("containers", out var requestedContainers)
            ? requestedContainers.EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal) : null;
        // Write only requested entries, without materializing a second complete map in memory.
        using (var stream = new FileStream(output, FileMode.CreateNew, FileAccess.Write))
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject(); writer.WriteString("map", map); writer.WriteString("sha256", hash);
            writer.WriteStartArray("entries");
            foreach (var entry in (IEnumerable)Call(resourceMap, "GetEntries")!)
            {
                var name = Convert.ToString(Member(entry, "Name"))!;
                var type = Convert.ToString(Member(entry, "Type"))!;
                var pathID = Convert.ToString(Member(entry, "PathID"), CultureInfo.InvariantCulture);
                var container = Convert.ToString(Member(entry, "Container"));
                if (!allowed.Contains(type) || names != null && !names.Contains(name) || pathIDs != null && !pathIDs.Contains(pathID)
                    || containers != null && !containers.Contains(container)) continue;
                writer.WriteStartObject();
                writer.WriteString("Name", name); writer.WriteString("Type", type);
                writer.WriteString("Container", container);
                writer.WriteString("Source", Convert.ToString(Member(entry, "Source")));
                writer.WriteString("PathID", pathID);
                var offset = Convert.ToInt64(Member(entry, "Offset"));
                if (offset < 0 || offset > 9007199254740991) throw new InvalidDataException("Offset cannot be represented losslessly in JavaScript");
                writer.WriteNumber("Offset", offset); writer.WriteEndObject();
            }
            writer.WriteEndArray(); writer.WriteEndObject();
        }
        if (FileHash(map) != hash) throw new InvalidDataException("Map changed during read; discard output");
    }
    else if (mode == "inspect")
    {
        var files = new List<object>();
        var nameTypes = request.TryGetProperty("nameTypes", out var requestedNameTypes) ? requestedNameTypes.EnumerateArray().Select(x => x.GetString()).ToHashSet(StringComparer.Ordinal) : new HashSet<string?>();
        if (nameTypes.Any(type => type is not ("GameObject" or "MonoScript"))) throw new InvalidDataException("Unsupported inventory name type");
        foreach (var sourceValue in request.GetProperty("sources").EnumerateArray())
        {
            var source = sourceValue.GetString()!;
            dynamic manager = Activator.CreateInstance(TypeOf("AssetsManager"))!;
            try
            {
                manager.Game = (dynamic)Call(TypeOf("GameManager"), "GetGame", request.GetProperty("game").GetString()!)!;
                manager.ResolveDependencies = false; manager.Silent = true; manager.SkipProcess = true;
                manager.LoadFiles(new[] { source }, false);
                var count = 0;
                foreach (var serialized in (IEnumerable)manager.assetsFileList)
                {
                    if (!SamePath(Origin(serialized), source)) continue;
                    count++;
                    var objects = ((IEnumerable)Member(serialized, "m_Objects")!).Cast<object>().Select(info => {
                        var type = Enum.GetName(TypeOf("ClassIDType"), Convert.ToInt32(Member(info, "classID"))) ?? "UnknownType";
                        var row = new Dictionary<string, object?> {
                            ["PathID"] = Convert.ToInt64(Member(info, "m_PathID")).ToString(CultureInfo.InvariantCulture),
                            ["Type"] = type, ["classID"] = Convert.ToInt32(Member(info, "classID")),
                            ["byteStart"] = Convert.ToInt64(Member(info, "byteStart")).ToString(CultureInfo.InvariantCulture),
                            ["bytes"] = Convert.ToUInt32(Member(info, "byteSize"))
                        };
                        if (nameTypes.Contains(type)) {
                            try {
                                var reader = Activator.CreateInstance(TypeOf("ObjectReader"), Member(serialized, "reader"), serialized, info, (object)manager.Game)!;
                                var asset = Activator.CreateInstance(TypeOf(type), reader)!;
                                row["Name"] = Convert.ToString(Member(asset, "m_Name")) ?? "";
                            } catch (Exception error) { row["nameError"] = error.GetBaseException().Message; }
                        }
                        return row;
                    }).ToArray();
                    files.Add(new { Source = source, Offset = SafeOffset(serialized), metadata = FileMetadata(serialized), objects });
                }
                if (count == 0) throw new InvalidDataException($"No serialized files loaded from {source}; inventory is incomplete");
            }
            finally { manager.Clear(); }
        }
        using var stream = new FileStream(output, FileMode.CreateNew, FileAccess.Write);
        JsonSerializer.Serialize(stream, new { schema = 1, files });
    }
    else if (mode is "lua" or "raw")
    {
        using var planDocument = JsonDocument.Parse(File.ReadAllText(request.GetProperty("request").GetString()!));
        var plan = planDocument.RootElement;
        var format = plan.GetProperty("format").GetString();
        if (format is not ("lua" or "payload" or "serialized" or "mesh" or "sprite")) throw new InvalidDataException("Unsupported raw format");
        var entries = plan.GetProperty("entries").EnumerateArray().ToArray();
        var results = new object[entries.Length];
        // Load each block once. Many Lua chunks share a block; output order still follows the plan.
        foreach (var group in entries.Select((entry, index) => (entry, index)).GroupBy(x => x.entry.GetProperty("Source").GetString()!))
        {
            dynamic manager = Activator.CreateInstance(TypeOf("AssetsManager"))!;
            try
            {
                manager.Game = (dynamic)(Call(TypeOf("GameManager"), "GetGame", plan.GetProperty("game").GetString()!) ?? throw new ArgumentException("Unknown game"));
                manager.ResolveDependencies = false; manager.Silent = true;
                // Serialized export needs only the object table, not successful class decoding.
                manager.SkipProcess = format == "serialized";
                var source = group.Key;
                foreach (var row in group)
                {
                    var entry = row.entry;
                    dynamic filter = Activator.CreateInstance(TypeOf("AssetsManager+AssetFilterDataItem"))!;
                    filter.Source = source; filter.Name = entry.GetProperty("Name").GetString()!;
                    filter.PathID = long.Parse(entry.GetProperty("PathID").GetString()!, CultureInfo.InvariantCulture);
                    filter.Offset = entry.GetProperty("Offset").GetInt64();
                    filter.Type = (dynamic)Enum.Parse(TypeOf("ClassIDType"), entry.GetProperty("Type").GetString()!);
                    manager.FilterData.Items.Add(filter);
                }
                manager.OffsetData.Add(source, group.Select(x => x.entry.GetProperty("Offset").GetInt64()).Distinct().ToList());
                manager.LoadFiles(new[] { source }, false);
                var loaded = new Dictionary<(long offset, string type, long id), List<object>>();
                var requestedObjects = group.Select(row => (row.entry.GetProperty("Offset").GetInt64(),
                    long.Parse(row.entry.GetProperty("PathID").GetString()!, CultureInfo.InvariantCulture))).ToHashSet();
                foreach (var serialized in (IEnumerable)manager.assetsFileList)
                {
                    var origin = Origin(serialized);
                    if (!SamePath(origin, source)) continue;
                    var offset = Convert.ToInt64(Member(serialized, "offset"));
                    var assets = format == "serialized"
                        ? ((IEnumerable)Member(serialized, "m_Objects")!).Cast<object>().Where(info =>
                            requestedObjects.Contains((offset, Convert.ToInt64(Member(info, "m_PathID")))))
                            .Select(info => Activator.CreateInstance(TypeOf("Object"), Activator.CreateInstance(TypeOf("ObjectReader"),
                                Member(serialized, "reader"), serialized, info, (object)manager.Game)!)!)
                        : ((IEnumerable)Member(serialized, "Objects")!).Cast<object>();
                    foreach (var asset in assets)
                    {
                        var key = (offset, Convert.ToString(Member(asset, "type"))!, Convert.ToInt64(Member(asset, "m_PathID")));
                        if (!loaded.TryGetValue(key, out var list)) loaded[key] = list = new List<object>();
                        list.Add(asset);
                    }
                }
                foreach (var row in group)
                {
                    var entry = row.entry;
                    var name = entry.GetProperty("Name").GetString()!;
                    var type = entry.GetProperty("Type").GetString()!;
                    var id = long.Parse(entry.GetProperty("PathID").GetString()!, CultureInfo.InvariantCulture);
                    var offset = entry.GetProperty("Offset").GetInt64();
                    loaded.TryGetValue((offset, type, id), out var matches);
                    if (matches?.Count != 1) throw new InvalidDataException($"Exact resource did not resolve uniquely: {name} / {id} ({matches?.Count ?? 0} matches)");
                    var selected = matches[0];
                    if (format != "serialized" && type == "TextAsset" && Convert.ToString(Member(selected, "m_Name")) != name) throw new InvalidDataException("TextAsset exact name mismatch");
                    var byteSize = Convert.ToInt64(Member(selected, "byteSize"));
                    if (byteSize > 256 * 1024 * 1024) throw new InvalidDataException("Raw object exceeds 256 MiB limit");
                    var bytes = format == "sprite" ? SpriteGeometry(selected)
                        : format == "mesh" ? MeshGeometry(selected)
                        : format == "serialized" ? (byte[])TypeOf("Object").GetMethod("GetRawData")!.Invoke(selected, null)!
                        : type == "Texture2D" ? (byte[])Member(selected, "image_data")!.GetType().GetMethod("GetData", Type.EmptyTypes)!.Invoke(Member(selected, "image_data"), null)!
                        : (byte[])Member(selected, type == "TextAsset" ? "m_Script" : "RawData")!;
                    if (bytes.LongLength > 256 * 1024 * 1024) throw new InvalidDataException("Payload exceeds 256 MiB limit");
                    if (format == "serialized" && bytes.LongLength != byteSize) throw new InvalidDataException("Truncated serialized object");
                    if (format == "lua" && (bytes.Length < 4 || bytes[0] != 0x1b || bytes[1] != 0x4c || bytes[2] != 0x75 || bytes[3] != 0x61))
                        throw new InvalidDataException($"Resource is not raw Lua bytecode (raw header: {Convert.ToHexString(bytes.AsSpan(0, Math.Min(16, bytes.Length)))}); no decryption/decompilation attempted");
                    var label = $"{row.index + 1:0000}";
                    var file = label + (format == "lua" ? ".luac" : format == "payload" ? ".bin" : format == "mesh" ? ".mesh.json" : format == "sprite" ? ".sprite.json" : ".serialized.bin");
                    using (var stream = new FileStream(Path.Combine(output, file), FileMode.CreateNew, FileAccess.Write)) stream.Write(bytes);
                    string? metadataFile = null;
                    if (format != "lua")
                    {
                        object typeTree = new { status = "not-requested" };
                        if (plan.GetProperty("includeTypeTree").GetBoolean())
                        {
                            // Base Object.Dump uses only the embedded type tree, not a guessed game schema.
                            var dump = (string?)TypeOf("Object").GetMethod("Dump", Type.EmptyTypes)!.Invoke(selected, null);
                            typeTree = new { status = "unavailable" };
                            if (dump != null)
                            {
                                var treeFile = label + ".typetree.txt";
                                using var tree = new StreamWriter(new FileStream(Path.Combine(output, treeFile), FileMode.CreateNew, FileAccess.Write));
                                tree.Write(dump); typeTree = new { status = "exported", file = treeFile };
                            }
                        }
                        var serialized = Member(selected, "assetsFile")!;
                        metadataFile = label + ".metadata.json";
                        using var meta = new FileStream(Path.Combine(output, metadataFile), FileMode.CreateNew, FileAccess.Write);
                        JsonSerializer.Serialize(meta, new { schema = 1, format, entry, bytes = bytes.Length, typeTree,
                            serializedFile = FileMetadata(serialized), texture = type == "Texture2D" && format == "payload" ? new {
                                width = Convert.ToInt32(Member(selected, "m_Width")), height = Convert.ToInt32(Member(selected, "m_Height")),
                                format = Convert.ToString(Member(selected, "m_TextureFormat")), mipCount = Convert.ToInt32(Member(selected, "m_MipCount")),
                                filterMode = Convert.ToInt32(Member(Member(selected, "m_TextureSettings")!, "m_FilterMode")),
                                wrapMode = Convert.ToInt32(Member(Member(selected, "m_TextureSettings")!, "m_WrapMode")),
                                anisotropy = Convert.ToInt32(Member(Member(selected, "m_TextureSettings")!, "m_Aniso")),
                                mipBias = Convert.ToSingle(Member(Member(selected, "m_TextureSettings")!, "m_MipBias")) } : null });
                    }
                    results[row.index] = new { Name = name, PathID = id.ToString(CultureInfo.InvariantCulture), file, metadata = metadataFile };
                }
            }
            finally { manager.Clear(); }
        }
        using var resultStream = new FileStream(Path.Combine(output, "raw-resources.json"), FileMode.CreateNew, FileAccess.Write);
        JsonSerializer.Serialize(resultStream, results);
    }
    else throw new ArgumentException("Unknown bridge operation");
    return 0;
}
catch (Exception error)
{
    while (error is TargetInvocationException && error.InnerException != null) error = error.InnerException;
    Console.Error.WriteLine(error.Message); return 1;
}

static string FileHash(string file) { using var stream = File.OpenRead(file); return Convert.ToHexString(SHA256.HashData(stream)).ToLowerInvariant(); }
static string Origin(object serialized)
{
    var original = Convert.ToString(Member(serialized, "originalPath"));
    return string.IsNullOrEmpty(original) ? Convert.ToString(Member(serialized, "fullName"))! : original;
}
static long SafeOffset(object serialized)
{
    var offset = Convert.ToInt64(Member(serialized, "offset"));
    if (offset < 0 || offset > 9007199254740991) throw new InvalidDataException("Unsafe serialized-file offset");
    return offset;
}
static object FileMetadata(object serialized)
{
    var header = Member(serialized, "header")!;
    return new { name = Convert.ToString(Member(serialized, "fileName")),
        unityVersion = Convert.ToString(Member(serialized, "unityVersion")),
        formatVersion = Convert.ToInt32(Member(header, "m_Version")),
        endianness = Convert.ToByte(Member(header, "m_Endianess")),
        targetPlatform = Convert.ToString(Member(serialized, "m_TargetPlatform")),
        externals = ((IEnumerable)Member(serialized, "m_Externals")!).Cast<object>().Select((external, index) => new {
            fileID = index + 1, fileName = Convert.ToString(Member(external, "fileName")),
            pathName = Convert.ToString(Member(external, "pathName")), guid = Convert.ToString(Member(external, "guid")),
            type = Convert.ToInt32(Member(external, "type"))
        }).ToArray() };
}
static bool SamePath(string a, string b) => string.Equals(Path.GetFullPath(a), Path.GetFullPath(b), OperatingSystem.IsWindows() ? StringComparison.OrdinalIgnoreCase : StringComparison.Ordinal);
// Exact case-sensitive reflection avoids the type/Type ambiguity of the previous PowerShell adapter.
static object? Member(object target, string name)
{
    var type = target.GetType();
    var field = type.GetField(name);
    if (field != null) return field.GetValue(target);
    var property = type.GetProperty(name);
    if (property != null) return property.GetValue(target);
    throw new MissingMemberException(type.FullName, name);
}
static object? Call(Type type, string name, params object[] args)
{
    var methods = type.GetMethods(BindingFlags.Public | BindingFlags.Static).Where(m => m.Name == name && m.GetParameters().Length == args.Length)
        .Where(m => m.GetParameters().Select((p, i) => p.ParameterType.IsInstanceOfType(args[i])).All(x => x)).ToArray();
    if (methods.Length != 1) throw new MissingMethodException($"Unsupported AnimeStudio API: {type.Name}.{name}");
    return methods[0].Invoke(null, args);
}

static byte[] MeshGeometry(object mesh)
{
    var count = Convert.ToInt32(Member(mesh, "m_VertexCount"));
    if (count < 0 || count > 10000000) throw new InvalidDataException("Invalid mesh vertex count");
    var vertices = (float[])Member(mesh, "m_Vertices")!;
    var indices = ((IEnumerable)Member(mesh, "m_Indices")!).Cast<object>().Select(Convert.ToUInt32).ToArray();
    if (vertices.Length != count * 3 || vertices.Any(value => !float.IsFinite(value)) || indices.Any(value => value >= count)) throw new InvalidDataException("Invalid mesh geometry");
    float[] Floats(string field) => (float[]?)Member(mesh, field) ?? Array.Empty<float>();
    return JsonSerializer.SerializeToUtf8Bytes(new { schema = 1, kind = "mesh", name = Convert.ToString(Member(mesh, "m_Name")),
        vertexCount = count, vertices, indices, colors = Floats("m_Colors"), uv0 = Floats("m_UV0"), uv1 = Floats("m_UV1"), normals = Floats("m_Normals"),
        subMeshes = ((IEnumerable)Member(mesh, "m_SubMeshes")!).Cast<object>().Select(sub => new {
            firstByte = Convert.ToUInt32(Member(sub, "firstByte")), indexCount = Convert.ToUInt32(Member(sub, "indexCount")), topology = Convert.ToString(Member(sub, "topology")),
            firstVertex = Convert.ToUInt32(Member(sub, "firstVertex")), vertexCount = Convert.ToUInt32(Member(sub, "vertexCount")) }).ToArray() });
}

static byte[] SpriteGeometry(object sprite)
{
    float[] Values(object value, params string[] fields) => fields.Select(field => Convert.ToSingle(Member(value, field))).ToArray();
    object Pointer(object value) => new { fileID = Convert.ToInt32(Member(value, "m_FileID")), PathID = Convert.ToInt64(Member(value, "m_PathID")).ToString(CultureInfo.InvariantCulture) };
    var data = Member(sprite, "m_RD")!;
    return JsonSerializer.SerializeToUtf8Bytes(new { schema = 1, kind = "sprite", name = Convert.ToString(Member(sprite, "m_Name")),
        rect = Values(Member(sprite, "m_Rect")!, "x", "y", "width", "height"),
        textureRect = Values(Member(data, "textureRect")!, "x", "y", "width", "height"),
        textureRectOffset = Values(Member(data, "textureRectOffset")!, "X", "Y"),
        uvTransform = Values(Member(data, "uvTransform")!, "X", "Y", "Z", "W"),
        texture = Pointer(Member(data, "texture")!), alphaTexture = Pointer(Member(data, "alphaTexture")!) });
}
