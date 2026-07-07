'use client';

import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Trash2, Plus } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useToast } from '@/hooks/use-toast';

export type FeatureType = {
  id: string;
  name: string;
  color: string;
  description?: string;
};

export default function FeatureManager() {
  const [features, setFeatures] = useState<FeatureType[]>([]);
  const [newFeature, setNewFeature] = useState({ name: '', color: '#ff0000', description: '' });
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  const fetchFeatures = React.useCallback(async () => {
    try {
      const res = await fetch('/web-api/features');
      const data = await res.json();
      if (data.items) {
        setFeatures(data.items);
      }
    } catch (error) {
      console.error('Failed to fetch features', error);
      toast({ title: 'Error', description: 'Failed to fetch features', variant: 'destructive' });
    }
  }, [toast]);

  useEffect(() => {
    fetchFeatures();
  }, [fetchFeatures]);

  const handleCreate = async () => {
    if (!newFeature.name) return;
    setLoading(true);
    try {
      const res = await fetch('/web-api/features', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newFeature),
      });
      if (!res.ok) throw new Error('Failed to create');

      await fetchFeatures();
      setNewFeature({ name: '', color: '#ff0000', description: '' });
      toast({ title: 'Success', description: 'Feature created' });
    } catch {
      toast({ title: 'Error', description: 'Failed to create feature', variant: 'destructive' });
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Are you sure?')) return;
    try {
      await fetch(`/web-api/features?id=${id}`, { method: 'DELETE' });
      await fetchFeatures();
      toast({ title: 'Success', description: 'Feature deleted' });
    } catch {
      toast({ title: 'Error', description: 'Failed to delete feature', variant: 'destructive' });
    }
  };

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Create Feature</CardTitle>
          <CardDescription>Define new feature types for polygon tagging.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-2">
            <Label>Name</Label>
            <Input
              value={newFeature.name}
              onChange={(e) => setNewFeature({ ...newFeature, name: e.target.value })}
              placeholder="e.g. Perimeter"
            />
          </div>
          <div className="grid gap-2">
            <Label>Color</Label>
            <div className="flex gap-2">
              <Input
                type="color"
                className="h-10 w-12 p-1"
                value={newFeature.color}
                onChange={(e) => setNewFeature({ ...newFeature, color: e.target.value })}
              />
              <Input
                value={newFeature.color}
                onChange={(e) => setNewFeature({ ...newFeature, color: e.target.value })}
                placeholder="#RRGGBB"
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Description</Label>
            <Input
              value={newFeature.description}
              onChange={(e) => setNewFeature({ ...newFeature, description: e.target.value })}
              placeholder="Optional description"
            />
          </div>
          <Button onClick={handleCreate} disabled={loading || !newFeature.name}>
            <Plus className="mr-2 h-4 w-4" /> Create Feature
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Existing Features</CardTitle>
          <CardDescription>Manage your defined features.</CardDescription>
        </CardHeader>
        <CardContent>
          {features.length === 0 ? (
            <div className="text-muted-foreground py-4 text-center">No features defined.</div>
          ) : (
            <ul className="space-y-2">
              {features.map((f) => (
                <li key={f.id} className="flex items-center justify-between rounded-md border p-2">
                  <div className="flex items-center gap-3">
                    <div className="h-4 w-4 rounded-full" style={{ backgroundColor: f.color }} />
                    <div>
                      <div className="font-medium">{f.name}</div>
                      {f.description && (
                        <div className="text-muted-foreground text-xs">{f.description}</div>
                      )}
                    </div>
                  </div>
                  <Button variant="ghost" size="icon" onClick={() => handleDelete(f.id)}>
                    <Trash2 className="text-destructive h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
