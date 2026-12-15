using BHome.Application.Operations;
using Npgsql;
using NpgsqlTypes;

namespace BHome.Infrastructure.Modules.Operations;

internal sealed partial class CompactOperationsRepository
{
    // Filter only the Owner-approved publication snapshot. Live room status is deliberately
    // read from rooms, since availability is operational state rather than public copy.
    private const string PublishedRoomSearchFrom = """
        FROM rooms r
        JOIN locations l ON l.id=r.location_id
        CROSS JOIN LATERAL (SELECT COALESCE(r.public_profile->'published',r.public_profile) AS profile) pub
        CROSS JOIN LATERAL (
          SELECT CASE WHEN jsonb_typeof(pub.profile->'indicativePrice')='number'
                      THEN (pub.profile->>'indicativePrice')::numeric ELSE NULL END AS price,
                 CASE WHEN jsonb_typeof(pub.profile->'areaM2')='number'
                      THEN (pub.profile->>'areaM2')::numeric ELSE NULL END AS area
        ) attributes
        WHERE l.is_active AND l.published_at IS NOT NULL AND r.published_at IS NOT NULL
          AND (@location IS NULL OR r.location_id=@location)
          AND (@q IS NULL OR r.room_number ILIKE @q ESCAPE '~' OR l.name ILIKE @q ESCAPE '~'
               OR l.address ILIKE @q ESCAPE '~' OR pub.profile->>'description' ILIKE @q ESCAPE '~')
          AND (@minPrice IS NULL OR attributes.price>=@minPrice)
          AND (@maxPrice IS NULL OR attributes.price<=@maxPrice)
          AND (@minArea IS NULL OR attributes.area>=@minArea)
          AND (@maxArea IS NULL OR attributes.area<=@maxArea)
          AND (@capacity IS NULL OR r.capacity>=@capacity)
          AND (@roomType IS NULL OR lower(pub.profile->>'roomType')=lower(@roomType))
          AND (@amenity IS NULL OR EXISTS (
                SELECT 1 FROM jsonb_array_elements_text(
                  CASE WHEN jsonb_typeof(pub.profile->'amenities')='array'
                       THEN pub.profile->'amenities' ELSE '[]'::jsonb END) amenity(value)
                WHERE lower(amenity.value)=lower(@amenity)))
          AND (@vacancy IS NULL OR r.status=@vacancy)
        """;

    private static void PublicSearchParameters(NpgsqlCommand command, PublicRoomSearchQuery query)
    {
        AddNullableUuid(command, "location", query.LocationId);
        command.Parameters.Add(new NpgsqlParameter("q", NpgsqlDbType.Text)
        {
            Value = string.IsNullOrWhiteSpace(query.Q) ? DBNull.Value :
            "%" + query.Q.Trim().Replace("~", "~~").Replace("%", "~%").Replace("_", "~_") + "%"
        });
        command.Parameters.Add(new NpgsqlParameter("roomType", NpgsqlDbType.Text)
        { Value = string.IsNullOrWhiteSpace(query.RoomType) ? DBNull.Value : query.RoomType.Trim() });
        command.Parameters.Add(new NpgsqlParameter("amenity", NpgsqlDbType.Text)
        { Value = string.IsNullOrWhiteSpace(query.Amenity) ? DBNull.Value : query.Amenity.Trim() });
        command.Parameters.Add(new NpgsqlParameter("minPrice", NpgsqlDbType.Numeric) { Value = (object?)query.MinPrice ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("maxPrice", NpgsqlDbType.Numeric) { Value = (object?)query.MaxPrice ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("minArea", NpgsqlDbType.Numeric) { Value = (object?)query.MinArea ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("maxArea", NpgsqlDbType.Numeric) { Value = (object?)query.MaxArea ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("capacity", NpgsqlDbType.Integer) { Value = (object?)query.Capacity ?? DBNull.Value });
        command.Parameters.Add(new NpgsqlParameter("vacancy", NpgsqlDbType.Smallint)
        { Value = query.Vacancy is null ? DBNull.Value : (short)Array.IndexOf(["Available", "OnHold", "Occupied", "Unavailable"], query.Vacancy) });
    }

    public async Task<PublicRoomSearchPage> SearchPublishedRoomsAsync(PublicRoomSearchQuery query, CancellationToken t)
    {
        await Open(t);
        await using var count = Command("SELECT count(*) " + PublishedRoomSearchFrom);
        PublicSearchParameters(count, query);
        var total = checked(Convert.ToInt32(await count.ExecuteScalarAsync(t)));

        await using var command = Command("""
            SELECT r.id,r.location_id,r.room_number,r.floor,r.capacity,r.status,pub.profile::text,
                   r.published_at,r.public_profile ? 'published',r.version,l.name,l.address
            """ + "\n" + PublishedRoomSearchFrom + "\n" + """

            ORDER BY CASE WHEN @sort='available' AND r.status=0 THEN 0
                          WHEN @sort='available' THEN 1 ELSE 0 END,
                     CASE WHEN @sort IN ('available','priceAsc') THEN attributes.price END ASC NULLS LAST,
                     CASE WHEN @sort='priceDesc' THEN attributes.price END DESC NULLS LAST,
                     CASE WHEN @sort='areaDesc' THEN attributes.area END DESC NULLS LAST,
                     l.name,r.room_number,r.id
            OFFSET @skip LIMIT @take
            """);
        PublicSearchParameters(command, query);
        command.Parameters.AddWithValue("sort", query.Sort);
        command.Parameters.AddWithValue("skip", checked((query.Page - 1) * query.PageSize));
        command.Parameters.AddWithValue("take", query.PageSize);
        var items = new List<RoomPublicContent>();
        await using var reader = await command.ExecuteReaderAsync(t);
        while (await reader.ReadAsync(t))
            items.Add(RoomContent(reader) with
            {
                Version = 0,
                LocationName = reader.GetString(10),
                LocationAddress = reader.GetString(11)
            });
        return new(items, total, query.Page, query.PageSize);
    }
}
