param([string]$Executable,[string]$Icon,[string]$Manifest)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;

public static class MalafatyResources
{
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern IntPtr BeginUpdateResource(string file, bool deleteExisting);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool UpdateResource(IntPtr update, IntPtr type, IntPtr name, ushort language, byte[] data, uint size);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool EndUpdateResource(IntPtr update, bool discard);

    private static void Add(IntPtr update, int type, int id, byte[] data)
    {
        if (!UpdateResource(update, (IntPtr)type, (IntPtr)id, 0, data, (uint)data.Length))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public static void Attach(string file, string icon, string manifest)
    {
        byte[] ico = File.ReadAllBytes(icon);
        ushort count = BitConverter.ToUInt16(ico, 4);
        IntPtr update = BeginUpdateResource(file, false);
        if (update == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error());
        bool discard = true;
        try
        {
            using (var group = new MemoryStream())
            using (var writer = new BinaryWriter(group))
            {
                writer.Write(ico, 0, 6);
                for (int i=0; i<count; i++)
                {
                    int descriptor = 6+16*i;
                    int length = BitConverter.ToInt32(ico, descriptor+8);
                    int offset = BitConverter.ToInt32(ico, descriptor+12);
                    byte[] image = new byte[length];
                    Buffer.BlockCopy(ico, offset, image, 0, length);
                    Add(update, 3, i+1, image);
                    writer.Write(ico, descriptor, 12);
                    writer.Write((ushort)(i+1));
                }
                writer.Flush();
                Add(update, 14, 101, group.ToArray());
            }
            if (!String.IsNullOrEmpty(manifest)) Add(update, 24, 1, File.ReadAllBytes(manifest));
            discard = false;
        }
        finally
        {
            if (!EndUpdateResource(update, discard) && !discard)
                throw new Win32Exception(Marshal.GetLastWin32Error());
        }
    }
}
'@
[MalafatyResources]::Attach($Executable,$Icon,$Manifest)
